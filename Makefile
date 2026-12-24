.PHONY: all build web generate check test e2e dev dev-login image

all: check test build

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o butterbean ./cmd/butterbean

web: node_modules
	node web/build.mjs

node_modules: package-lock.json
	npm ci
	touch node_modules

# Run after changing internal/schema.
generate:
	go run ./cmd/genschema > web/src/schema.gen.ts

check: node_modules
	@test -z "$$(gofmt -l cmd internal web/*.go)" || { echo "run gofmt on:"; gofmt -l cmd internal web/*.go; exit 1; }
	go vet ./...
	npm run --silent check

test: node_modules
	go test -race ./...
	npm test --silent

# Browser tests against the real binary. The first time, get a browser with
# `npx playwright install chromium`.
e2e: build
	npm run --silent e2e

# The app on http://localhost:8080. Run `make dev-login` next to it.
dev: build
	BUTTERBEAN_URL=http://localhost:8080 BUTTERBEAN_ADDR=localhost:8080 \
	BUTTERBEAN_OIDC_ISSUER=http://localhost:9096 BUTTERBEAN_OIDC_CLIENT_ID=butterbean BUTTERBEAN_OIDC_CLIENT_SECRET=dev-secret \
	./butterbean

# A login provider that lets you in under any name.
dev-login:
	go run ./cmd/devoidc

image:
	docker build -t butterbean .
