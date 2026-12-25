package workorderdrafts

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// EMAIL_TEMPLATES_TEST_DATABASE_URL (or ASK_CONTEXT_TEST_DATABASE_URL) names an
// administrative connection. Each run creates and drops its own database.
func draftsTestDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("EMAIL_TEMPLATES_TEST_DATABASE_URL")
	if url == "" {
		url = os.Getenv("ASK_CONTEXT_TEST_DATABASE_URL")
	}
	if url == "" {
		t.Skip("set EMAIL_TEMPLATES_TEST_DATABASE_URL to run PostgreSQL integration tests")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = admin.Close(ctx) })
	database := "work_order_drafts_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{database}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+pgx.Identifier{database}.Sanitize()); err != nil {
			t.Error(err)
		}
	})
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Database = database
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	for _, file := range []string{"051_work_order_drafts.sql", "051_work_order_drafts.sql"} { // twice: idempotent
		if _, err := db.Exec(ctx, readMigration(t, file)); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
	}
	return db
}

func readMigration(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile("../../../migrations/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestMigration051Postgres(t *testing.T) {
	db := draftsTestDB(t)
	ctx := context.Background()
	repo := NewRepository(db)
	items, err := repo.List(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 19 {
		t.Fatalf("got %d seeds", len(items))
	}
	if items[0].Section != "repair_log" || items[6].Section != "problem_description" || items[12].Section != "work_done" || items[18].Section != "new_job_default" {
		t.Fatal("incorrect section order")
	}
	bodies := map[string]string{
		"Initial diagnosis":           "Status:\n\n- Diagnosis in progress\n\nWork Done:\n\n- Tested the unit and confirmed the reported symptom: [symptom].\n- Disassembled the unit and inspected [board/mechanism].\n- Found [finding] on [component].",
		"Waiting on parts":            "Status:\n\n- Waiting on Part (s)\n\nWork Done:\n\n- Confirmed [component] is faulty and needs replacement.\n- Requested [quantity] × [part description].\n- Awaiting parts before continuing the repair.",
		"6-question intake checklist": "1. Main problem: \n2. Side / mode (L/R/Both, input): \n3. When it happens (Always / On & off / Warm-up): \n4. Volume / knobs change it?: \n5. History / parts brought: \n6. Request / call before major work?: ",
	}
	for _, item := range items {
		if want, ok := bodies[item.Title]; ok && item.Body != want {
			t.Errorf("%s body = %q, want %q", item.Title, item.Body, want)
		}
	}
	for _, statement := range []string{
		"INSERT INTO public.work_order_drafts (section,title,body) VALUES ('bad','Title','Body')",
		"INSERT INTO public.work_order_drafts (section,title,body) VALUES ('repair_log','  ','Body')",
		"INSERT INTO public.work_order_drafts (section,title,body) VALUES ('repair_log','Title','  ')",
	} {
		if _, err := db.Exec(ctx, statement); err == nil {
			t.Errorf("constraint accepted %s", statement)
		}
	}
	s := NewService(repo)
	saved, err := s.Update(ctx, items[0].ID, Input{Section: "repair_log", Title: items[0].Title, Hint: "Edited", Body: "Edited body  "})
	if err != nil {
		t.Fatal(err)
	}
	if !saved.IsDefault || saved.UpdatedAt.Before(items[0].UpdatedAt) {
		t.Fatalf("updated = %+v", saved)
	}
	if _, err := db.Exec(ctx, readMigration(t, "051_work_order_drafts.sql")); err != nil {
		t.Fatal(err)
	}
	items, err = repo.List(ctx, "repair_log")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 6 || items[0].Body != "Edited body  " {
		t.Fatal("reapplying migration changed an edited seed")
	}
	created, err := s.Create(ctx, Input{Section: "repair_log", Title: " Custom ", Body: "  Untrimmed body \n"})
	if err != nil {
		t.Fatal(err)
	}
	if created.SortOrder != 70 || created.IsDefault || created.Body != "  Untrimmed body \n" {
		t.Fatalf("created = %+v", created)
	}
	moved, err := s.Update(ctx, created.ID, Input{Section: "work_done", Title: "Moved", Body: "Moved body"})
	if err != nil || moved.Section != "work_done" {
		t.Fatalf("move = %+v, %v", moved, err)
	}
	if err := s.Delete(ctx, created.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, created.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing delete = %v", err)
	}
	if _, err := s.Update(ctx, created.ID, Input{Section: "work_done", Title: "Gone", Body: "Gone"}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing update = %v", err)
	}
}
