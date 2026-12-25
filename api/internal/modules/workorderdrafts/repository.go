package workorderdrafts

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Draft struct {
	ID        int64     `json:"id"`
	Section   string    `json:"section"`
	Title     string    `json:"title"`
	Hint      string    `json:"hint"`
	Body      string    `json:"body"`
	SortOrder int       `json:"sort_order"`
	IsDefault bool      `json:"is_default"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Repository struct{ db *pgxpool.Pool }

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

const draftColumns = `id, section, title, hint, body, sort_order, is_default, created_at, updated_at`

func scanDraft(row pgx.Row) (Draft, error) {
	var item Draft
	err := row.Scan(&item.ID, &item.Section, &item.Title, &item.Hint, &item.Body, &item.SortOrder, &item.IsDefault, &item.CreatedAt, &item.UpdatedAt)
	return item, err
}

func (r *Repository) List(ctx context.Context, section string) ([]Draft, error) {
	rows, err := r.db.Query(ctx, `SELECT `+draftColumns+` FROM public.work_order_drafts
		WHERE ($1 = '' OR section = $1)
		ORDER BY CASE section WHEN 'repair_log' THEN 1 WHEN 'problem_description' THEN 2
			WHEN 'work_done' THEN 3 WHEN 'new_job_default' THEN 4 END,
			sort_order, created_at, id`, section)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Draft{}
	for rows.Next() {
		item, err := scanDraft(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *Repository) Create(ctx context.Context, input Input) (Draft, error) {
	return scanDraft(r.db.QueryRow(ctx, `INSERT INTO public.work_order_drafts (section, title, hint, body, sort_order)
		SELECT $1, $2, $3, $4, COALESCE(MAX(sort_order), 0) + 10
		FROM public.work_order_drafts WHERE section = $1
		RETURNING `+draftColumns, input.Section, input.Title, input.Hint, input.Body))
}

func (r *Repository) Update(ctx context.Context, id int64, input Input) (Draft, error) {
	item, err := scanDraft(r.db.QueryRow(ctx, `UPDATE public.work_order_drafts
		SET section = $2, title = $3, hint = $4, body = $5, updated_at = now()
		WHERE id = $1 RETURNING `+draftColumns, id, input.Section, input.Title, input.Hint, input.Body))
	if errors.Is(err, pgx.ErrNoRows) {
		return Draft{}, ErrNotFound
	}
	return item, err
}

func (r *Repository) Delete(ctx context.Context, id int64) error {
	result, err := r.db.Exec(ctx, `DELETE FROM public.work_order_drafts WHERE id = $1`, id)
	if err == nil && result.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}
