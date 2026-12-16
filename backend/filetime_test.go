package gobridge

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func writeSource(t *testing.T, content string) string {
	t.Helper()
	src := filepath.Join(t.TempDir(), "IMG_0001.JPG")
	if err := os.WriteFile(src, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return src
}

func TestCopyFileToSetsModificationTime(t *testing.T) {
	src := writeSource(t, "photo bytes")
	// A nested destination: photo backup's byDate layout creates the day
	// folder with the first photo of that day.
	dst := filepath.Join(t.TempDir(), "2021-03-04", "IMG_0001.JPG")
	taken := time.Date(2021, 3, 4, 5, 6, 7, 0, time.UTC)

	if err := copyFileTo(src, dst, taken); err != nil {
		t.Fatalf("copyFileTo: %v", err)
	}

	got, err := os.ReadFile(dst)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "photo bytes" {
		t.Errorf("content = %q, want %q", got, "photo bytes")
	}
	info, err := os.Stat(dst)
	if err != nil {
		t.Fatal(err)
	}
	if !info.ModTime().Equal(taken) {
		t.Errorf("modification time = %v, want %v", info.ModTime().UTC(), taken)
	}
}

func TestCopyFileToWithoutTimeIsDatedNow(t *testing.T) {
	src := writeSource(t, "x")
	// The source is old; a copy with no time given must not inherit that.
	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(src, old, old); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "copy.jpg")
	before := time.Now().Add(-5 * time.Second)

	if err := copyFileTo(src, dst, time.Time{}); err != nil {
		t.Fatalf("copyFileTo: %v", err)
	}

	info, err := os.Stat(dst)
	if err != nil {
		t.Fatal(err)
	}
	if info.ModTime().Before(before) {
		t.Errorf("modification time = %v, want the time of the copy (after %v)", info.ModTime(), before)
	}
}

func TestCopyFileToMissingSourceLeavesNoFile(t *testing.T) {
	dst := filepath.Join(t.TempDir(), "copy.jpg")
	err := copyFileTo(filepath.Join(t.TempDir(), "nope.jpg"), dst, time.Now())
	if err == nil {
		t.Fatal("copyFileTo with a missing source returned nil")
	}
	if _, statErr := os.Stat(dst); !os.IsNotExist(statErr) {
		t.Errorf("destination exists after a failed copy (stat error: %v)", statErr)
	}
}
