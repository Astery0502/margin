package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Missing fields defer to the extension catalog. Empty lists explicitly disable a capability.
type modelCapabilities struct {
	Reasoning *[]struct {
		Effort string `json:"effort"`
	} `json:"supported_reasoning_levels,omitempty"`
	Tiers *[]struct {
		ID string `json:"id"`
	} `json:"service_tiers,omitempty"`
	Speeds  *[]string `json:"additional_speed_tiers,omitempty"`
	Input   *[]string `json:"input_modalities,omitempty"`
	Context int       `json:"context_window,omitempty"`
}

func (p provider) openAI(ctx context.Context, cmd command, send func(any) error) error {
	switch cmd.Op {
	case "status":
		var status message
		err := p.vault.transaction(ctx, func(s *state) (bool, error) {
			accounts := []message{}
			for _, r := range s.Accounts {
				accounts = append(accounts, message{"id": r.ClientID, "email": r.Email})
			}
			status = message{"connected": s.Session != nil, "email": s.Registration.Email, "accounts": accounts, "selected": s.Registration.ClientID, "generation": s.Generation}
			return false, nil
		})
		if err != nil {
			return err
		}
		return send(status)
	case "login":
		if err := p.login(ctx, cmd.Account, send); err != nil {
			return err
		}
		return send(message{"done": true})
	case "logout":
		confirmed, err := p.logout(ctx)
		if err != nil {
			return err
		}
		return send(message{"revoked": confirmed})
	case "response", "models":
		return p.openAIRequest(ctx, cmd, send)
	default:
		return errors.New("Unsupported Margin Connect operation.")
	}
}

func (p provider) openAIRequest(ctx context.Context, cmd command, send func(any) error) error {
	op, body := cmd.Op, cmd.Body
	access, err := p.access(ctx, cmd.Generation, op == "response")
	if err != nil {
		return err
	}
	if access == "" {
		if op == "models" {
			return send(message{"connected": false})
		}
		return errors.New("Connect your ChatGPT account before sending.")
	}
	method, path := "GET", "/models"
	var content io.Reader
	if op == "response" {
		var payload map[string]json.RawMessage
		if json.Unmarshal([]byte(body), &payload) != nil || payload["model"] == nil {
			return errors.New("Invalid model request.")
		}
		payload["stream"] = json.RawMessage("true")
		payload["store"] = json.RawMessage("false")
		for _, field := range strings.Fields("background conversation max_output_tokens max_tool_calls metadata moderation multi_agent prompt prompt_cache_retention prompt_cache_options safety_identifier temperature top_logprobs top_p truncation user previous_response_id") {
			delete(payload, field)
		}
		var cancel context.CancelFunc
		ctx, cancel = context.WithCancel(ctx)
		defer cancel()
		go p.vault.watchSession(ctx, cancel, cmd.Generation)
		encoded, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		content = bytes.NewReader(encoded)
		method = "POST"
		path = "/responses"
	}
	req, err := http.NewRequestWithContext(ctx, method, p.resource+path, content)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+access)
	if op == "response" {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "text/event-stream")
	}
	res, err := p.client.Do(req)
	if err != nil {
		return connectionError(err, "Margin Connect could not reach OpenAI.")
	}
	defer res.Body.Close()
	if res.StatusCode == 401 {
		err = p.vault.transaction(ctx, func(s *state) (bool, error) {
			if s.Session != nil && s.Session.Access == access {
				s.Session.Expires = time.Time{}
				return true, nil
			}
			return false, nil
		})
		if err != nil {
			return err
		}
		return &providerHTTPError{res.StatusCode, "OpenAI declined this session. Try again to refresh it, or reconnect in settings."}
	}
	if res.StatusCode != 200 {
		return &providerHTTPError{res.StatusCode, fmt.Sprintf("OpenAI returned HTTP %d. Check the account's model access and usage limits.", res.StatusCode)}
	}
	if op == "models" {
		var list struct {
			Models []struct {
				modelCapabilities
				Slug, Visibility string
				Name             string `json:"display_name"`
			}
		}
		if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&list) != nil || list.Models == nil {
			return errors.New("OpenAI returned an unreadable model list.")
		}
		ids := []string{}
		names := map[string]string{}
		capabilities := map[string]modelCapabilities{}
		for _, m := range list.Models {
			if m.Visibility == "list" && m.Slug != "" {
				ids = append(ids, m.Slug)
				names[m.Slug] = m.Name
				capabilities[m.Slug] = m.modelCapabilities
			}
		}
		return send(message{"connected": true, "modelIds": ids, "names": names, "capabilities": capabilities})
	}
	return streamFrames(res, send, "OpenAI")
}
