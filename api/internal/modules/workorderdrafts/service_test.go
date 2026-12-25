package workorderdrafts

import (
	"context"
	"strings"
	"testing"
)

type fakeStore struct {
	input   Input
	section string
	id      int64
	err     error
}

func (f *fakeStore) List(_ context.Context, section string) ([]Draft, error) {
	f.section = section
	return []Draft{{ID: 1, Section: "repair_log", Title: "Diagnosis", Body: "Body"}}, f.err
}
func (f *fakeStore) Create(_ context.Context, input Input) (Draft, error) {
	f.input = input
	return Draft{ID: 1, Section: input.Section, Title: input.Title, Hint: input.Hint, Body: input.Body}, f.err
}
func (f *fakeStore) Update(ctx context.Context, id int64, input Input) (Draft, error) {
	f.id = id
	return f.Create(ctx, input)
}
func (f *fakeStore) Delete(_ context.Context, id int64) error { f.id = id; return f.err }

func TestServicePreservesBodyAndTrimsLabels(t *testing.T) {
	store := &fakeStore{}
	s := NewService(store)
	input := Input{Section: "new_job_default", Title: "  Checklist \n", Hint: " Short hint \t", Body: "\n1. Main problem: \n2. History: "}
	for _, update := range []bool{false, true} {
		var err error
		if update {
			_, err = s.Update(context.Background(), 42, input)
		} else {
			_, err = s.Create(context.Background(), input)
		}
		if err != nil {
			t.Fatal(err)
		}
		if store.input.Title != "Checklist" || store.input.Hint != "Short hint" || store.input.Body != input.Body {
			t.Fatalf("stored input = %#v", store.input)
		}
	}
	if store.id != 42 {
		t.Fatal("update must use the supplied ID")
	}
}

func TestValidation(t *testing.T) {
	good := Input{Section: "repair_log", Title: "Title", Body: "Body"}
	cases := []struct {
		name, want string
		patch      func(*Input)
	}{
		{"section", "invalid section", func(i *Input) { i.Section = "other" }},
		{"empty section", "invalid section", func(i *Input) { i.Section = "" }},
		{"title required", "title is required", func(i *Input) { i.Title = " \t\n" }},
		{"body required", "body is required", func(i *Input) { i.Body = " \t\n" }},
		{"title length", "title", func(i *Input) { i.Title = strings.Repeat("é", 121) }},
		{"hint length", "hint", func(i *Input) { i.Hint = strings.Repeat("x", 201) }},
		{"body length", "body", func(i *Input) { i.Body = strings.Repeat("x", 10001) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			input := good
			tc.patch(&input)
			// A nil store ensures neither create nor update reaches persistence.
			s := NewService(nil)
			if _, err := s.Create(context.Background(), input); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("create error = %v, want %q", err, tc.want)
			}
			if _, err := s.Update(context.Background(), 1, input); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("update error = %v, want %q", err, tc.want)
			}
		})
	}
	for _, section := range []string{"repair_log", "problem_description", "work_done", "new_job_default"} {
		input := Input{Section: section, Title: strings.Repeat("é", 120), Hint: strings.Repeat("h", 200), Body: strings.Repeat("b", 10000)}
		if _, err := validate(input); err != nil {
			t.Fatalf("exact limits for %s: %v", section, err)
		}
	}
	if _, err := NewService(nil).List(context.Background(), "bad"); err == nil || err.Error() != "invalid section" {
		t.Fatalf("list error = %v", err)
	}
}
