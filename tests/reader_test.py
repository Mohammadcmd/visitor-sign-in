"""Tap-to-sign-out's reader script (server/reader.py), fed fake key events the
way the Linux kernel sends them: a reader's fast typing becomes a card number,
a person's slow typing doesn't, and the event size matches this computer's
(16 bytes on 32-bit Raspberry Pi OS, 24 on 64-bit).
    python3 tests/reader_test.py
"""
import importlib.util
import io
import os
import struct
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('reader', os.path.join(HERE, '..', 'server', 'reader.py'))
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)

checks = 0


def ok(cond, msg):
    global checks
    assert cond, msg
    checks += 1


# The kernel's event layout: two C longs, then 2 + 2 + 4 bytes.
long_size = struct.calcsize('l')
ok(reader.EVENT.size == (16 if long_size == 4 else 24), 'event size %d for %d-bit' % (reader.EVENT.size, long_size * 8))
ok(struct.calcsize('<iiHHi') == 16, 'the 32-bit layout is 16 bytes (Raspberry Pi OS 32-bit, even on a 64-bit kernel)')
ok(struct.calcsize('<qqHHi') == 24, 'the 64-bit layout is 24 bytes')

KEY = {ch: code for code, ch in reader.KEYS.items() if code < 71}


def presses(text, gap, start=1000.0):
    """(code, value, time) for typing text then Enter, gap seconds apart."""
    out, t = [], start
    for ch in text:
        out += [(KEY[ch], 1, t), (KEY[ch], 0, t + 0.002)]
        t += gap
    out += [(28, 1, t), (28, 0, t + 0.002)]
    return out


def feed(dev, events):
    tags = []
    for code, value, t in events:
        tag = dev.key(code, value, t)
        if tag:
            tags.append(tag)
    return tags


class Fake(reader.Device):
    def __init__(self):  # no file
        self.path, self.name, self.fd = 'fake', 'fake', -1
        self.chars, self.last, self.fast, self.shift, self.grabbed = [], 0.0, True, False, False


ok(feed(Fake(), presses('0004567890', 0.008)) == ['0004567890'], 'a reader typing a card number and Enter is a tap')
ok(feed(Fake(), presses('0004567890', 0.15)) == [], 'a person typing the same is not')
ok(feed(Fake(), presses('12', 0.008)) == [], 'too short to be a card')
dev = Fake()
ok(feed(dev, presses('hello', 0.2) + presses('04a1b2c3', 0.01, start=2000.0)) == ['04a1b2c3'], 'a tap after some typing still counts')
shifted = [(42, 1, 1.0)] + [(KEY[c], 1, 1.0 + i * 0.01) for i, c in enumerate('abcd')] + [(42, 0, 1.05), (28, 1, 1.06)]
ok(feed(Fake(), shifted) == ['ABCD'], 'capital letters (hex card numbers)')
keypad = [(79, 1, 1.0), (80, 1, 1.01), (81, 1, 1.02), (82, 1, 1.03), (96, 1, 1.04)]
ok(feed(Fake(), keypad) == ['1230'], 'number-pad digits and Enter')

# The whole program, reading a device file (a pipe standing in for /dev/input/eventN).
with tempfile.TemporaryDirectory() as tmp:
    path = os.path.join(tmp, 'event7')
    os.mkfifo(path)
    reader.glob.glob = lambda pattern: [path]
    reader.types_keys = lambda p: True
    reader.device_name = lambda p: 'Test RFID reader'
    out, err = io.StringIO(), io.StringIO()
    real_out, real_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out, err
    threading.Thread(target=reader.main, daemon=True).start()
    w = os.open(path, os.O_WRONLY)  # waits until the program opens it
    t0 = 1700000000
    data = b''
    for code, value, t in presses('1234567890', 0.006):
        sec = int(t0 + t - 1000)
        data += reader.EVENT.pack(sec, int((t - int(t)) * 1e6), reader.EV_KEY, code, value)
        data += reader.EVENT.pack(sec, 0, 0, 0, 0)  # the SYN events between keys
    os.write(w, data)
    end = time.time() + 5
    while '1234567890' not in out.getvalue() and time.time() < end:
        time.sleep(0.05)
    sys.stdout, sys.stderr = real_out, real_err
    ok('{"tag": "1234567890", "device": "Test RFID reader"}' in out.getvalue(), 'the program prints the tap as a line of JSON: %r' % out.getvalue())
    ok('Reader found: Test RFID reader' in err.getvalue(), 'and says which device is the reader: %r' % err.getvalue())
    os.close(w)

print('reader tests passed (%d checks)' % checks)
