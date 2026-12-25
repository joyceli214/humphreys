package workorderdrafts

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

var ErrNotFound = errors.New("work order draft not found")

type validationError struct{ message string }

func (e validationError) Error() string { return e.message }

type Input struct {
	Section string `json:"section"`
	Title   string `json:"title"`
	Hint    string `json:"hint"`
	Body    string `json:"body"`
}

func validSection(section string) bool {
	switch section {
	case "repair_log", "problem_description", "work_done", "new_job_default":
		return true
	}
	return false
}

func validate(input Input) (Input, error) {
	input.Title = strings.TrimSpace(input.Title)
	input.Hint = strings.TrimSpace(input.Hint)
	if !validSection(input.Section) {
		return input, validationError{"invalid section"}
	}
	if input.Title == "" {
		return input, validationError{"title is required"}
	}
	if strings.TrimSpace(input.Body) == "" {
		return input, validationError{"body is required"}
	}
	for _, field := range []struct {
		name, value string
		max         int
	}{{"title", input.Title, 120}, {"hint", input.Hint, 200}, {"body", input.Body, 10000}} {
		if utf8.RuneCountInString(field.value) > field.max {
			return input, validationError{fmt.Sprintf("%s must be at most %d characters", field.name, field.max)}
		}
	}
	return input, nil
}

type Store interface {
	List(context.Context, string) ([]Draft, error)
	Create(context.Context, Input) (Draft, error)
	Update(context.Context, int64, Input) (Draft, error)
	Delete(context.Context, int64) error
}

type Service struct{ repo Store }

func NewService(repo Store) *Service { return &Service{repo: repo} }

func (s *Service) List(ctx context.Context, section string) ([]Draft, error) {
	if section != "" && !validSection(section) {
		return nil, validationError{"invalid section"}
	}
	return s.repo.List(ctx, section)
}

func (s *Service) Create(ctx context.Context, input Input) (Draft, error) {
	input, err := validate(input)
	if err != nil {
		return Draft{}, err
	}
	return s.repo.Create(ctx, input)
}

func (s *Service) Update(ctx context.Context, id int64, input Input) (Draft, error) {
	input, err := validate(input)
	if err != nil {
		return Draft{}, err
	}
	return s.repo.Update(ctx, id, input)
}

func (s *Service) Delete(ctx context.Context, id int64) error { return s.repo.Delete(ctx, id) }
