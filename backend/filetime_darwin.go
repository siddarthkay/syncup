package gobridge

import (
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// setCreationTime sets the creation time of path, the "Created" date the
// Files app shows on iOS. (This file is built for iOS too: GOOS=ios takes the
// darwin files.)
//
// utimes cannot do it. It only drags the creation time back as a side effect
// when the new modification time is earlier, which would leave a file dated
// later than now with the wrong creation time.
func setCreationTime(path string, t time.Time) error {
	ts, err := unix.TimeToTimespec(t)
	if err != nil {
		return err
	}
	attrs := unix.Attrlist{
		Bitmapcount: unix.ATTR_BIT_MAP_COUNT,
		Commonattr:  unix.ATTR_CMN_CRTIME,
	}
	buf := unsafe.Slice((*byte)(unsafe.Pointer(&ts)), unsafe.Sizeof(ts))
	return unix.Setattrlist(path, &attrs, buf, 0)
}
