package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

var origins string // Filled from the extension manifest at build time.

type command struct {
	Op, Body, Account, Key string
	Generation             int
}
type message = map[string]any

func frame(value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(data) > 1024*1024 {
		return errors.New("The native reply is too large.")
	}
	if err = binary.Write(os.Stdout, binary.LittleEndian, uint32(len(data))); err != nil {
		return err
	}
	_, err = os.Stdout.Write(data)
	return err
}
func readCommand(reader io.Reader) (command, error) {
	var size uint32
	var cmd command
	if err := binary.Read(reader, binary.LittleEndian, &size); err != nil {
		return cmd, err
	}
	if size == 0 || size > 64<<20 {
		return cmd, errors.New("Native request exceeds the supported size.")
	}
	data := make([]byte, size)
	if _, err := io.ReadFull(reader, data); err != nil {
		return cmd, err
	}
	err := json.Unmarshal(data, &cmd)
	return cmd, err
}
func (p provider) operate(ctx context.Context, cmd command, send func(any) error) error {
	if strings.HasPrefix(cmd.Op, "deepseek-") {
		return p.deepseek(ctx, cmd, send)
	}
	return p.openAI(ctx, cmd, send)
}

func main() {
	support, err := supportDirectory()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	client := &http.Client{Transport: newSystemProxyTransport(systemProxy), CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	p := provider{issuer, resource, client, vault{filepath.Join(support, "Margin", "Connect")}}
	if len(os.Args) == 1 || strings.HasPrefix(os.Args[1], "-psn_") {
		setupWindow(support)
		return
	}
	if os.Args[1] == "--remove-accounts" {
		confirmed, err := p.removeAccounts()
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if !confirmed {
			os.Exit(2)
		}
		return
	}
	runNative(p)
}

func (p provider) removeAccounts() (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	lock, err := hostLock(p.vault.directory, true)
	if err != nil {
		return false, err
	}
	defer lock.Close()
	confirmed, err := p.logout(ctx)
	if err != nil {
		return false, err
	}
	for _, v := range []vault{p.vault, {filepath.Join(p.vault.directory, "DeepSeek")}} {
		// Migrate any old credential before removing it, including DeepSeek-only installs.
		if err := v.transaction(ctx, func(s *state) (bool, error) { return false, nil }); err != nil {
			return false, err
		}
		if err := records.remove(v.directory); err != nil && !errors.Is(err, os.ErrNotExist) {
			return false, err
		}
	}
	return confirmed, nil
}

func runNative(p provider) {
	if !slices.Contains(strings.Fields(origins), os.Args[1]) {
		return
	}
	cmd, err := readCommand(os.Stdin)
	if err != nil {
		return
	}
	if cmd.Op == "capabilities" {
		frame(message{"protocol": 2})
		return
	}
	cmd.Op = strings.TrimPrefix(cmd.Op, "v2-")
	lock, err := hostLock(p.vault.directory, false)
	if err != nil {
		frame(message{"error": err.Error()})
		return
	}
	defer lock.Close()
	limit := 45 * time.Second
	if cmd.Op == "login" {
		limit = 5 * time.Minute
	}
	if cmd.Op == "response" || cmd.Op == "deepseek-response" {
		limit = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	// Closing the extension port must stop the callback listener or upstream model request.
	go func() { var b [1]byte; os.Stdin.Read(b[:]); cancel() }()
	if err = p.operate(ctx, cmd, frame); err != nil {
		reply := message{"error": err.Error()}
		var upstream *providerHTTPError
		if errors.As(err, &upstream) {
			reply["status"] = upstream.status
		}
		frame(reply)
	}
}
