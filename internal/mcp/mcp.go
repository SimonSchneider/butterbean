// Package mcp answers programs that speak the Model Context Protocol, which is
// how AI agents use tools. It has the part of the protocol that a server with
// only tools needs: single requests over HTTP, without sessions or streams.
//
// Since version 2026-07-28 every request says which version it speaks. Older
// clients say it once, in "initialize". Both work, as nothing is remembered
// between requests in either case.
package mcp

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
)

const modern = "2026-07-28"

// Versions with "initialize", the latest first.
var legacy = []string{"2025-11-25", "2025-06-18", "2025-03-26"}

const (
	codeParse          = -32700
	codeInvalidRequest = -32600
	codeNoMethod       = -32601
	codeInvalidParams  = -32602
	codeInternal       = -32603
	codeHeaderMismatch = -32020
	codeVersion        = -32022
)

const maxBody = 1 << 20

// Tool is something an agent can do for a user.
type Tool struct {
	Name        string          `json:"name"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
	Annotations Annotations     `json:"annotations"`

	// Call gets the arguments as JSON, and returns something to answer as JSON.
	Call func(ctx context.Context, userID string, args json.RawMessage) (any, error) `json:"-"`
}

// Annotations tell the client when to ask the user first.
type Annotations struct {
	ReadOnly    bool `json:"readOnlyHint"`
	Destructive bool `json:"destructiveHint"`
	Idempotent  bool `json:"idempotentHint"`
	OpenWorld   bool `json:"openWorldHint"`
}

// Problem is an error that the agent can do something about.
type Problem struct{ Text string }

func (p Problem) Error() string { return p.Text }

// Server offers tools.
type Server struct {
	Name, Title, Version string
	Instructions         string
	Tools                []Tool
}

type request struct {
	Version string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		Name            string          `json:"name"`
		Arguments       json.RawMessage `json:"arguments"`
		ProtocolVersion string          `json:"protocolVersion"`
		Meta            struct {
			ProtocolVersion string `json:"io.modelcontextprotocol/protocolVersion"`
		} `json:"_meta"`
	} `json:"params"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

type object = map[string]any

// Serve answers one message from the user's agent.
func (s *Server) Serve(w http.ResponseWriter, r *http.Request, userID string) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		fail(w, http.StatusRequestEntityTooLarge, nil, rpcError{Code: codeInvalidRequest, Message: "The message is too large"})
		return
	}
	var req request
	if err := json.Unmarshal(body, &req); err != nil {
		code := codeParse
		if json.Valid(body) {
			code = codeInvalidRequest
		}
		fail(w, http.StatusBadRequest, nil, rpcError{Code: code, Message: "Send one JSON-RPC message"})
		return
	}
	if req.Version != "2.0" || req.Method == "" {
		fail(w, http.StatusBadRequest, req.ID, rpcError{Code: codeInvalidRequest, Message: "This isn't a JSON-RPC request"})
		return
	}
	if len(req.ID) == 0 || bytes.Equal(req.ID, []byte("null")) {
		w.WriteHeader(http.StatusAccepted) // a notification, and none of them matter here
		return
	}
	isModern := req.Params.Meta.ProtocolVersion != "" || r.Header.Get("MCP-Protocol-Version") == modern
	if isModern {
		if e := check(r.Header, req); e != nil {
			fail(w, http.StatusBadRequest, req.ID, *e)
			return
		}
	}
	result, e := s.answer(r.Context(), userID, req, isModern)
	if e != nil {
		status := http.StatusOK
		if isModern && e.Code == codeNoMethod {
			status = http.StatusNotFound
		}
		fail(w, status, req.ID, *e)
		return
	}
	if isModern {
		result["resultType"] = "complete"
		result["_meta"] = object{"io.modelcontextprotocol/serverInfo": s.info()}
	}
	write(w, http.StatusOK, object{"jsonrpc": "2.0", "id": req.ID, "result": result})
}

// check compares what a request says about itself with its headers, which is
// what anything between the client and here goes by.
func check(h http.Header, req request) *rpcError {
	version := req.Params.Meta.ProtocolVersion
	for name, want := range map[string]string{"MCP-Protocol-Version": version, "Mcp-Method": req.Method, "Mcp-Name": req.Params.Name} {
		if name == "Mcp-Name" && req.Method != "tools/call" {
			continue
		}
		if got := decode(h.Get(name)); got == "" || got != want {
			return &rpcError{Code: codeHeaderMismatch, Message: "Header mismatch: " + name + " is missing or differs from the body"}
		}
	}
	if version != modern {
		return &rpcError{Code: codeVersion, Message: "Unsupported protocol version", Data: object{"supported": versions(), "requested": version}}
	}
	return nil
}

// decode reads a header that may be in Base64, as names can have any letters.
func decode(value string) string {
	inner, ok := strings.CutPrefix(value, "=?base64?")
	if !ok || !strings.HasSuffix(inner, "?=") {
		return value
	}
	b, err := base64.StdEncoding.DecodeString(strings.TrimSuffix(inner, "?="))
	if err != nil {
		return ""
	}
	return string(b)
}

func versions() []string { return append([]string{modern}, legacy...) }

func (s *Server) info() object {
	return object{"name": s.Name, "title": s.Title, "version": s.Version}
}

func (s *Server) answer(ctx context.Context, userID string, req request, isModern bool) (object, *rpcError) {
	capabilities := object{"tools": object{}}
	cacheable := func(o object) object {
		if isModern {
			o["ttlMs"], o["cacheScope"] = 3_600_000, "public"
		}
		return o
	}
	switch req.Method {
	case "server/discover":
		if isModern {
			return cacheable(object{"supportedVersions": versions(), "capabilities": capabilities, "instructions": s.Instructions}), nil
		}
	case "initialize":
		if !isModern {
			version := req.Params.ProtocolVersion
			if !slices.Contains(legacy, version) {
				version = legacy[0]
			}
			return object{"protocolVersion": version, "capabilities": capabilities, "serverInfo": s.info(), "instructions": s.Instructions}, nil
		}
	case "ping":
		if !isModern {
			return object{}, nil
		}
	case "tools/list":
		return cacheable(object{"tools": s.Tools}), nil
	case "tools/call":
		i := slices.IndexFunc(s.Tools, func(t Tool) bool { return t.Name == req.Params.Name })
		if i < 0 {
			return nil, &rpcError{Code: codeInvalidParams, Message: "Unknown tool: " + req.Params.Name}
		}
		args := req.Params.Arguments
		if len(args) == 0 || bytes.Equal(args, []byte("null")) {
			args = json.RawMessage("{}")
		}
		out, err := s.Tools[i].Call(ctx, userID, args)
		var problem Problem
		if errors.As(err, &problem) {
			return object{"content": content(problem.Text), "isError": true}, nil
		}
		if err == nil {
			var text []byte
			if text, err = marshal(out); err == nil {
				return object{"content": content(string(text))}, nil
			}
		}
		slog.Error("tool failed", "tool", req.Params.Name, "err", err)
		return nil, &rpcError{Code: codeInternal, Message: "Something went wrong on the server"}
	}
	return nil, &rpcError{Code: codeNoMethod, Message: "Method not found: " + req.Method}
}

func content(text string) []object { return []object{{"type": "text", "text": text}} }

// marshal leaves characters such as & as they are, for whoever reads it.
func marshal(v any) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	err := enc.Encode(v)
	return bytes.TrimSpace(b.Bytes()), err
}

func fail(w http.ResponseWriter, status int, id json.RawMessage, e rpcError) {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	write(w, status, object{"jsonrpc": "2.0", "id": id, "error": e})
}

func write(w http.ResponseWriter, status int, v any) {
	b, err := marshal(v)
	if err != nil {
		slog.Error("write response", "err", err)
		status = http.StatusInternalServerError
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(b)
}
