package main

import (
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
)

type providerHTTPError struct {
	status  int
	message string
}

func (e *providerHTTPError) Error() string { return e.message }

func streamFrames(res *http.Response, send func(any) error, name string) error {
	// Subscription responses can omit Content-Type. The SDK validates the SSE terminal event.
	if header := res.Header.Get("Content-Type"); header != "" {
		media, _, err := mime.ParseMediaType(header)
		if err != nil || media != "text/event-stream" {
			return fmt.Errorf("%s did not return a streaming response.", name)
		}
	}
	if err := send(message{"start": true}); err != nil {
		return err
	}
	buf := make([]byte, 32<<10)
	for {
		n, err := res.Body.Read(buf)
		if n > 0 {
			if e := send(message{"chunk": buf[:n]}); e != nil {
				return e
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return errors.New("The response stream was interrupted.")
		}
	}
	return send(message{"done": true})
}
