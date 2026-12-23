package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestTheHubSeesTheRealVisitor(t *testing.T) {
	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, strings.Join(r.Header.Values("X-Forwarded-For"), "|"))
	}))
	defer hub.Close()
	ask := func(ctx context.Context) string {
		r := httptest.NewRequest("GET", "/r/abc", nil).WithContext(ctx)
		r.Header.Set("X-Forwarded-For", "6.6.6.6") // a visitor cannot choose who they are
		w := httptest.NewRecorder()
		proxy(strings.TrimPrefix(hub.URL, "http://")).ServeHTTP(w, r)
		return w.Body.String()
	}
	if got := ask(context.WithValue(context.Background(), visitor{}, "203.0.113.7")); got != "203.0.113.7" {
		t.Fatal(got)
	}
	if got := ask(context.Background()); got != "unknown" {
		t.Fatal(got)
	}
}

func TestTheNameIsRandomAndStays(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	first, err := name(a)
	if err != nil {
		t.Fatal(err)
	}
	again, _ := name(a)
	other, _ := name(b)
	if again != first || other == first || !strings.HasPrefix(first, "room-") || len(first) != 15 {
		t.Fatal(first, again, other)
	}
	if host, _ := os.Hostname(); strings.Contains(first, strings.ToLower(host)) {
		t.Fatal(first)
	}
}
