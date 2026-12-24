package server

import "sync"

// hub tells connected devices that there is something new to fetch. It carries
// no data: devices always fetch through sync, where access is checked.
type hub struct {
	mu   sync.Mutex
	subs map[string]map[*subscription]bool // by user id
}

type subscription struct {
	device string
	wake   chan struct{} // holds at most one pending wake-up
}

func newHub() *hub { return &hub{subs: map[string]map[*subscription]bool{}} }

func (h *hub) subscribe(userID, device string) (*subscription, func()) {
	s := &subscription{device: device, wake: make(chan struct{}, 1)}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.subs[userID] == nil {
		h.subs[userID] = map[*subscription]bool{}
	}
	h.subs[userID][s] = true
	return s, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.subs[userID], s)
		if len(h.subs[userID]) == 0 {
			delete(h.subs, userID)
		}
	}
}

// notify wakes the users' devices, except the one that made the change.
func (h *hub) notify(userIDs []string, exceptDevice string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, id := range userIDs {
		for s := range h.subs[id] {
			if exceptDevice != "" && s.device == exceptDevice {
				continue
			}
			select {
			case s.wake <- struct{}{}:
			default: // already has one coming
			}
		}
	}
}
