package workorderdrafts

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"humphreys/api/internal/modules/auth/security"

	"github.com/gin-gonic/gin"
)

func TestHandlers(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		name, method, path, body, want string
		status                         int
		storeError                     error
	}{
		{"list", "GET", "/api/work-order-drafts", "", `"items":[`, 200, nil},
		{"filtered", "GET", "/api/work-order-drafts?section=work_done", "", `"items":[`, 200, nil},
		{"bad section", "GET", "/api/work-order-drafts?section=nope", "", `"error":"invalid section"`, 400, nil},
		{"create", "POST", "/api/work-order-drafts", `{"section":"repair_log","title":" Title ","body":"Body"}`, `"title":"Title"`, 201, nil},
		{"update", "PATCH", "/api/work-order-drafts/42", `{"section":"work_done","title":"T","body":"Body"}`, `"section":"work_done"`, 200, nil},
		{"delete", "DELETE", "/api/work-order-drafts/42", "", `"deleted":true`, 200, nil},
		{"invalid JSON", "POST", "/api/work-order-drafts", `{`, `"error":"invalid payload"`, 400, nil},
		{"wrong JSON type", "PATCH", "/api/work-order-drafts/1", `{"title":5}`, `"error":"invalid payload"`, 400, nil},
		{"required", "POST", "/api/work-order-drafts", `{"section":"repair_log"}`, `"error":"title is required"`, 400, nil},
		{"bad update ID", "PATCH", "/api/work-order-drafts/nope", `{}`, `"error":"invalid id"`, 400, nil},
		{"bad delete ID", "DELETE", "/api/work-order-drafts/nope", "", `"error":"invalid id"`, 400, nil},
		{"negative ID", "DELETE", "/api/work-order-drafts/-1", "", `"error":"invalid id"`, 400, nil},
		{"missing update", "PATCH", "/api/work-order-drafts/42", `{"section":"repair_log","title":"T","body":"B"}`, `"error":"work order draft not found"`, 404, ErrNotFound},
		{"missing delete", "DELETE", "/api/work-order-drafts/42", "", `"error":"work order draft not found"`, 404, ErrNotFound},
		{"store failure", "GET", "/api/work-order-drafts", "", `"error":`, 500, errors.New("database offline")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeStore{err: tc.storeError}
			router := gin.New()
			router.Use(func(c *gin.Context) {
				c.Set("auth_claims", &security.Claims{Scope: []string{"work_orders:read", "work_orders:update"}})
			})
			RegisterRoutes(router.Group("/api"), &Handler{service: NewService(store)})
			response := httptest.NewRecorder()
			request := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			request.Header.Set("Content-Type", "application/json")
			router.ServeHTTP(response, request)
			if response.Code != tc.status || !strings.Contains(response.Body.String(), tc.want) {
				t.Fatalf("got %d %s, want %d containing %s", response.Code, response.Body, tc.status, tc.want)
			}
			if tc.name == "filtered" && store.section != "work_done" {
				t.Fatal("section filter was not passed to the store")
			}
		})
	}
}

func TestRoutePermissions(t *testing.T) {
	for _, method := range []string{"GET", "POST", "PATCH", "DELETE"} {
		for _, permission := range []string{"work_orders:read", "work_orders:update"} {
			router := gin.New()
			router.Use(func(c *gin.Context) { c.Set("auth_claims", &security.Claims{Scope: []string{permission}}) })
			RegisterRoutes(router.Group("/api"), &Handler{service: NewService(&fakeStore{})})
			path := "/api/work-order-drafts"
			if method == "PATCH" || method == "DELETE" {
				path += "/1"
			}
			response := httptest.NewRecorder()
			request := httptest.NewRequest(method, path, strings.NewReader(`{"section":"repair_log","title":"T","body":"B"}`))
			request.Header.Set("Content-Type", "application/json")
			router.ServeHTTP(response, request)
			allowed := (method == "GET" && permission == "work_orders:read") || (method != "GET" && permission == "work_orders:update")
			if (response.Code < 300) != allowed {
				t.Errorf("%s with %s: got %d", method, permission, response.Code)
			}
		}
	}
}
