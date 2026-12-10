package com.kodivisualizer.core;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Follows the WebSocket frame headers in a client's stream and fails before a
 * message larger than the limit is read. NanoWSD allocates a frame's declared
 * length up front, so the check has to happen below it.
 */
final class FrameLimit extends FilterInputStream {
    private final long limit;
    /** Header bytes seen of the current frame. */
    private int header;
    private int opcode;
    private boolean last;
    private boolean masked;
    private int lengthBytes;
    private long length;
    /** Bytes of the current frame's payload still to pass. */
    private long payload;
    private int maskBytes;
    /** Bytes of the message being assembled from fragments. */
    private long message;

    FrameLimit(InputStream in, long limit) {
        super(in);
        this.limit = limit;
    }

    @Override
    public int read() throws IOException {
        int value = super.read();
        if (value >= 0) {
            follow(value);
        }
        return value;
    }

    @Override
    public int read(byte[] buffer, int offset, int count) throws IOException {
        int read = super.read(buffer, offset, count);
        int i = 0;
        while (i < read) {
            if (payload > 0) {
                int skip = (int) Math.min(payload, read - i);
                payload -= skip;
                i += skip;
            } else {
                follow(buffer[offset + i] & 0xff);
                i++;
            }
        }
        return read;
    }

    @Override
    public long skip(long count) throws IOException {
        throw new IOException("skipping would lose track of the frames");
    }

    @Override
    public boolean markSupported() {
        return false;
    }

    private void follow(int value) throws IOException {
        if (payload > 0) {
            payload--;
            return;
        }
        if (header == 0) {
            last = (value & 0x80) != 0;
            opcode = value & 0x0f;
            header = 1;
        } else if (header == 1) {
            masked = (value & 0x80) != 0;
            int short7 = value & 0x7f;
            lengthBytes = short7 == 126 ? 2 : short7 == 127 ? 8 : 0;
            length = lengthBytes == 0 ? short7 : 0;
            maskBytes = masked ? 4 : 0;
            header = 2;
            if (lengthBytes == 0) {
                lengthKnown();
            }
        } else if (lengthBytes > 0) {
            length = length << 8 | value;
            if (--lengthBytes == 0) {
                lengthKnown();
            }
        } else {
            maskBytes--;
            if (maskBytes == 0) {
                startPayload();
            }
        }
    }

    private void lengthKnown() throws IOException {
        // Opcodes 8 and up are control frames, which do not join a message.
        boolean data = opcode < 8;
        long total = data ? message + length : length;
        if (length < 0 || total < 0 || total > limit) {
            throw new IOException("message is larger than " + limit + " bytes");
        }
        if (data) {
            message = last ? 0 : total;
        }
        if (maskBytes == 0) {
            startPayload();
        }
    }

    private void startPayload() {
        payload = length;
        header = 0;
    }
}
