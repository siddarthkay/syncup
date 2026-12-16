package gobridge

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func creationTime(t *testing.T, path string) time.Time {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		t.Fatalf("no Stat_t for %s", path)
	}
	return time.Unix(st.Birthtimespec.Sec, st.Birthtimespec.Nsec)
}

// The creation time is what the Files app on iOS shows as "Created", and what
// siddarthkay/syncup#98 is about.
func TestCopyFileToSetsCreationTime(t *testing.T) {
	cases := map[string]time.Time{
		"photo taken in the past": time.Date(2021, 3, 4, 5, 6, 7, 0, time.UTC),
		// utimes alone moves the creation time only backwards, so a date
		// after now shows that the creation time is really set.
		"date later than now": time.Now().Add(72 * time.Hour).Truncate(time.Second),
	}
	for name, taken := range cases {
		t.Run(name, func(t *testing.T) {
			src := writeSource(t, "photo bytes")
			dst := filepath.Join(t.TempDir(), "IMG_0001.JPG")

			if err := copyFileTo(src, dst, taken); err != nil {
				t.Fatalf("copyFileTo: %v", err)
			}

			if got := creationTime(t, dst); !got.Equal(taken) {
				t.Errorf("creation time = %v, want %v", got.UTC(), taken.UTC())
			}
			info, err := os.Stat(dst)
			if err != nil {
				t.Fatal(err)
			}
			if !info.ModTime().Equal(taken) {
				t.Errorf("modification time = %v, want %v", info.ModTime().UTC(), taken.UTC())
			}
		})
	}
}
