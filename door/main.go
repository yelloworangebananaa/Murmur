// Gives one port of this computer a public https address through Tailscale Funnel, for as long as it runs.
//
//	door <state folder> <port>
//
// It is a Tailscale device of its own: it neither needs nor touches the Tailscale app of this computer. Its name is
// random, because the name of every public address ends up in public certificate logs for good.
// It prints "page <url>" when a person has to log in or allow something, "url <address>" when the address is there, and
// ends when its input closes, so it never outlives Overprint.
package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/envknob"
	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tsnet"
)

func main() {
	log.SetOutput(io.Discard)
	if len(os.Args) != 3 {
		fail(errors.New("usage: door <state folder> <port>"))
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	go func() { _, _ = io.Copy(io.Discard, os.Stdin); stop() }()
	go func() { <-ctx.Done(); time.Sleep(2 * time.Second); os.Exit(0) }() // whatever still hangs
	if err := run(ctx, os.Args[1], os.Args[2]); err != nil && ctx.Err() == nil {
		fail(err)
	}
}

func fail(err error) { fmt.Fprintln(os.Stderr, err); os.Exit(1) }

// The same name every time, so that an invite link keeps working.
func name(dir string) (string, error) {
	file := filepath.Join(dir, "name")
	if b, err := os.ReadFile(file); err == nil && strings.HasPrefix(string(b), "room-") {
		return string(b), nil
	}
	n := "room-" + strings.ToLower(rand.Text()[:10])
	return n, os.WriteFile(file, []byte(n), 0o600)
}

func run(ctx context.Context, dir, port string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	host, err := name(dir)
	if err != nil {
		return err
	}
	envknob.SetNoLogsNoSupport() // no activity logs to Tailscale
	quiet := func(string, ...any) {}
	s := &tsnet.Server{Dir: dir, Hostname: host, UserLogf: quiet, Logf: quiet}
	defer s.Close()
	if err := s.Start(); err != nil {
		return err
	}
	lc, err := s.LocalClient()
	if err != nil {
		return err
	}
	if err := ready(ctx, lc); err != nil {
		return err
	}
	names := s.CertDomains()
	if len(names) == 0 || !strings.HasPrefix(names[0], "room-") {
		return errors.New("Tailscale did not give the room a name of its own")
	}
	// Also from inside: computers in the same Tailscale network find this name at its private address.
	ln, err := s.ListenFunnel("tcp", ":443")
	if err != nil {
		return err
	}
	fmt.Println("url https://" + names[0])
	// Everyone's connection is closed before this device disappears, or their side would not notice for a while.
	var open sync.Map
	go func() {
		<-ctx.Done()
		open.Range(func(c, _ any) bool { _ = c.(net.Conn).Close(); return true })
		time.Sleep(500 * time.Millisecond)
		_ = ln.Close()
	}()
	type itself struct{}
	to := proxy("127.0.0.1:" + port)
	pass := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Upgrade") != "" { // the server forgets such a connection, and this call lasts as long as it does
			defer open.Delete(r.Context().Value(itself{}))
		}
		to.ServeHTTP(w, r)
	})
	web := &http.Server{Handler: pass, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute,
		ConnContext: func(ctx context.Context, c net.Conn) context.Context {
			open.Store(c, true)
			return withVisitor(context.WithValue(ctx, itself{}, c), c)
		},
		ConnState: func(c net.Conn, s http.ConnState) {
			if s == http.StateClosed {
				open.Delete(c)
			}
		}}
	return web.Serve(ln)
}

// Waits until this device is logged in and may use Funnel, and shows the pages where a person does that.
func ready(ctx context.Context, lc *local.Client) error {
	shown, asked := "", false
	page := func(u string) {
		if u != "" && u != shown {
			shown = u
			fmt.Println("page " + u)
		}
	}
	for ; ; time.Sleep(time.Second) {
		st, err := lc.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}
		if st.BackendState == ipn.NeedsMachineAuth.String() {
			return errors.New("the owner of this Tailscale network has to approve this device first")
		}
		if st.BackendState != ipn.Running.String() {
			page(st.AuthURL)
			continue
		}
		if allowed(st) {
			return nil
		}
		if asked {
			continue
		}
		asked = true
		f, err := lc.QueryFeature(ctx, "funnel")
		if err != nil {
			return err
		}
		if !f.Complete && f.URL == "" {
			return errors.New("this Tailscale account may not open rooms to the internet: " + strings.Join(strings.Fields(f.Text), " "))
		}
		page(f.URL)
	}
}

func allowed(st *ipnstate.Status) bool {
	return st.Self != nil && len(st.CertDomains) > 0 && ipn.CheckFunnelAccess(443, st.Self) == nil
}

type visitor struct{}

// The hub locks out addresses that try many keys, so it has to know who is really there.
func withVisitor(ctx context.Context, c net.Conn) context.Context {
	if t, ok := c.(*tls.Conn); ok {
		c = t.NetConn()
	}
	if f, ok := c.(*ipn.FunnelConn); ok {
		return context.WithValue(ctx, visitor{}, f.Src.Addr().String())
	}
	if host, _, err := net.SplitHostPort(c.RemoteAddr().String()); err == nil {
		return context.WithValue(ctx, visitor{}, host)
	}
	return ctx
}

func proxy(to string) http.Handler {
	target := &url.URL{Scheme: "http", Host: to}
	return &httputil.ReverseProxy{ErrorLog: log.Default(), Rewrite: func(r *httputil.ProxyRequest) {
		r.SetURL(target)
		from, ok := r.In.Context().Value(visitor{}).(string)
		if !ok {
			from = "unknown"
		}
		r.Out.Header.Set("X-Forwarded-For", from) // what the visitor wrote in it is gone
	}}
}
