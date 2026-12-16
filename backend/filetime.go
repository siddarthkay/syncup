package gobridge

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"time"
)

// maxJSMillis is the latest time a JS Date can hold.
const maxJSMillis = 8.64e15

// timeFromJSMillis is the zero time for anything that is not a date a JS
// Date could hold after 1970: zero, a negative number, NaN, an infinity.
func timeFromJSMillis(ms float64) time.Time {
	if !(ms > 0 && ms <= maxJSMillis) {
		return time.Time{}
	}
	return time.UnixMilli(int64(ms))
}

// copyFileTo copies src to dst, creating dst's directory when needed.
//
// A non-zero modTime becomes the copy's modification time, and its creation
// time where the platform lets that be set (see setCreationTime). Syncthing
// sends the modification time to the other devices, and a gallery there falls
// back to it for a picture with no EXIF date, so a backed-up photo has to
// carry the date it was taken, not the moment it was copied.
//
// The times are best effort: a copy that is complete but dated now is still
// returned as a success, because failing it would keep the photo out of the
// backup for good on a filesystem that refuses to set times.
func copyFileTo(src, dst string, modTime time.Time) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(dst)
		return err
	}
	// Close before setting the times: data still buffered at that point
	// would be written afterwards and move the modification time again.
	if err := out.Close(); err != nil {
		os.Remove(dst)
		return err
	}
	if modTime.IsZero() {
		return nil
	}
	if err := setFileTimes(dst, modTime); err != nil {
		slog.Warn("copy kept, but its file times could not be set", "path", dst, "err", err)
	}
	return nil
}

// setFileTimes gives path the modification time t and, where there is one to
// set, the creation time t. The access time is left alone.
func setFileTimes(path string, t time.Time) error {
	if err := os.Chtimes(path, time.Time{}, t); err != nil {
		return err
	}
	return setCreationTime(path, t)
}
