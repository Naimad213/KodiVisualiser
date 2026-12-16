package com.kodivisualizer.core;

import java.util.Locale;

/** The error codes of the protocol. */
public enum ErrorCode {
    UNKNOWN_FIELD, BAD_TYPE, OUT_OF_RANGE, BAD_OPTION, APPLY_FAILED, STALE_SCHEMA,
    BAD_MESSAGE, PROTOCOL_MISMATCH, UNKNOWN_OPMODE, BAD_STATE, UNSUPPORTED;

    public String wireName() {
        return name().toLowerCase(Locale.ROOT);
    }
}
