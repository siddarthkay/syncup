//go:build !darwin

package gobridge

import "time"

// setCreationTime does nothing here: Android (Linux) has no call that sets a
// file's creation time. The modification time is the one that matters there.
func setCreationTime(string, time.Time) error {
	return nil
}
