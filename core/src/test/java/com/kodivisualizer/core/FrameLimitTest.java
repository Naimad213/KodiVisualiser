package com.kodivisualizer.core;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

public class FrameLimitTest {
    private static final int LIMIT = 1000;

    /** A masked client frame. */
    static byte[] frame(int opcode, boolean last, int length) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write((last ? 0x80 : 0) | opcode);
        if (length < 126) {
            out.write(0x80 | length);
        } else if (length < 65536) {
            out.write(0x80 | 126);
            out.write(length >> 8);
            out.write(length & 0xff);
        } else {
            out.write(0x80 | 127);
            for (int shift = 56; shift >= 0; shift -= 8) {
                out.write((int) ((long) length >> shift) & 0xff);
            }
        }
        out.write(new byte[4], 0, 4);
        out.write(new byte[length], 0, length);
        return out.toByteArray();
    }

    private static int drain(byte[] bytes, int chunk) throws IOException {
        InputStream in = new FrameLimit(new ByteArrayInputStream(bytes), LIMIT);
        int total = 0;
        if (chunk == 1) {
            while (in.read() >= 0) {
                total++;
            }
        } else {
            byte[] buffer = new byte[chunk];
            int read;
            while ((read = in.read(buffer)) >= 0) {
                total += read;
            }
        }
        return total;
    }

    private static byte[] join(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            out.write(part, 0, part.length);
        }
        return out.toByteArray();
    }

    private static void refused(byte[] bytes) {
        for (int chunk : new int[] {1, 3, 4096}) {
            try {
                drain(bytes, chunk);
                fail("accepted in chunks of " + chunk);
            } catch (IOException expected) {
                // Refused.
            }
        }
    }

    @Test
    public void passesMessagesUpToTheLimit() throws IOException {
        byte[] bytes = join(frame(1, true, 5), frame(1, true, LIMIT), frame(1, false, 600),
                frame(9, true, 100), frame(0, true, 400), frame(1, true, LIMIT));
        for (int chunk : new int[] {1, 3, 4096}) {
            assertEquals(bytes.length, drain(bytes, chunk));
        }
    }

    @Test
    public void refusesALargeFrameAndLargeFragments() {
        refused(frame(1, true, LIMIT + 1));
        refused(frame(1, true, 70000));
        refused(join(frame(1, false, 600), frame(0, true, 401)));
    }

    @Test
    public void refusesADeclaredLengthBeforeItsBytesArrive() {
        // A header announcing two gigabytes, with nothing after it.
        refused(new byte[] {(byte) 0x81, (byte) 0xff, 0, 0, 0, 0, 0x7f, -1, -1, -1});
        refused(new byte[] {(byte) 0x81, (byte) 0xff, -1, -1, -1, -1, -1, -1, -1, -1});
    }
}
