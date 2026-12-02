#!/usr/bin/env python3
"""Tap-to-sign-out on the Raspberry Pi (server/README.md).

Reads a USB NFC/RFID reader of the kind that "types" the card number and
Enter, and prints one line per tap for the Visitor Sign-In program
(visitor-server.mjs starts this and signs the visitor out):

    {"tag": "0004567890", "device": "Sycreader RFID Technology"}

Python's standard library only, so it runs on 32-bit and 64-bit Raspberry Pi
OS Lite with nothing to install. The program's user must be in the "input"
group to read /dev/input (install-pi.sh does that).

Every keyboard-like device is watched. A reader is told apart from a keyboard
by how it types: a burst of keys, each within a few milliseconds of the last,
ending in Enter. Once a device has typed like that it is "grabbed", so its
typing no longer reaches the Pi's console. Devices plugged in later are found
within a few seconds.
"""
import fcntl
import glob
import json
import os
import select
import struct
import sys
import time

# struct input_event: a time (two C longs: 4 bytes each on 32-bit, 8 on 64-bit),
# then type, code and value. The kernel gives 32-bit programs the 32-bit form
# even on a 64-bit kernel, so the native size of this program is always right.
EVENT = struct.Struct('llHHi')
EV_KEY = 1
EVIOCGRAB = 0x40044590  # _IOW('E', 0x90, int)

KEYS = {}
for code, ch in zip(range(2, 12), '1234567890'):
    KEYS[code] = ch
for row, start in (('qwertyuiop', 16), ('asdfghjkl', 30), ('zxcvbnm', 44)):
    for i, ch in enumerate(row):
        KEYS[start + i] = ch
KEYS.update({71: '7', 72: '8', 73: '9', 75: '4', 76: '5', 77: '6', 79: '1', 80: '2', 81: '3', 82: '0'})  # keypad
ENTER = {28, 96}
SHIFT = {42, 54}

MAX_GAP = 0.08      # seconds between keys: readers type far faster than people
MIN_LEN = 4         # characters in a card number


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def device_name(path):
    try:
        with open('/sys/class/input/%s/device/name' % os.path.basename(path)) as f:
            return f.read().strip()
    except OSError:
        return os.path.basename(path)


def types_keys(path):
    """True for devices that have letter or digit keys (keyboards, readers, barcode scanners)."""
    try:
        with open('/sys/class/input/%s/device/capabilities/key' % os.path.basename(path)) as f:
            words = f.read().split()
    except OSError:
        return False
    if not words:
        return False
    # A bitmap in hex words, most significant first: bit n is key code n. The
    # digit keys (codes 2 to 11) and Enter (28) are all in the last word.
    low = int(words[-1], 16)
    return all(low >> c & 1 for c in (2, 3, 4, 28))


class Device:
    def __init__(self, path):
        self.path = path
        self.name = device_name(path)
        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        self.chars = []
        self.last = 0.0
        self.fast = True
        self.shift = False
        self.grabbed = False

    def close(self):
        try:
            os.close(self.fd)
        except OSError:
            pass

    def grab(self):
        if self.grabbed:
            return
        try:
            fcntl.ioctl(self.fd, EVIOCGRAB, 1)
            self.grabbed = True
            log('Reader found: %s' % self.name)
        except OSError as err:
            log('Reader found: %s (could not take it over: %s)' % (self.name, err))
            self.grabbed = True

    def key(self, code, value, now):
        """One key event; returns a card number when a tap has ended."""
        if code in SHIFT:
            self.shift = value != 0
            return None
        if value != 1:  # presses only (not releases or repeats)
            return None
        gap = now - self.last
        self.last = now
        if gap > MAX_GAP * 4:
            self.chars, self.fast = [], True
        elif self.chars and gap > MAX_GAP:
            self.fast = False
        if code in ENTER:
            tag = ''.join(self.chars)
            ok = self.fast and len(tag) >= MIN_LEN
            self.chars, self.fast = [], True
            return tag if ok else None
        ch = KEYS.get(code)
        if ch:
            self.chars.append(ch.upper() if self.shift else ch)
        return None


def main():
    devices = {}
    last_scan = 0.0
    while True:
        now = time.monotonic()
        if now - last_scan > 3:
            last_scan = now
            for path in sorted(glob.glob('/dev/input/event*')):
                if path in devices or not types_keys(path):
                    continue
                try:
                    devices[path] = Device(path)
                except OSError as err:
                    if err.errno == 13:
                        log('No permission to read %s: add this user to the "input" group.' % path)
        fds = {d.fd: d for d in devices.values()}
        try:
            ready, _, _ = select.select(list(fds), [], [], 3)
        except (OSError, ValueError):
            ready = []
        for fd in ready:
            dev = fds[fd]
            try:
                data = os.read(fd, EVENT.size * 64)
            except BlockingIOError:
                continue
            except OSError:
                dev.close()  # unplugged
                devices.pop(dev.path, None)
                continue
            for i in range(0, len(data) - EVENT.size + 1, EVENT.size):
                sec, usec, etype, code, value = EVENT.unpack_from(data, i)
                if etype != EV_KEY:
                    continue
                tag = dev.key(code, value, sec + usec / 1e6)  # when the key was pressed, by the kernel's clock
                if tag:
                    dev.grab()
                    print(json.dumps({'tag': tag, 'device': dev.name}), flush=True)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
