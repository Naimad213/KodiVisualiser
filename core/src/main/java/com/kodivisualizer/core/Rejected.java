package com.kodivisualizer.core;

/** Why a patch was refused. */
final class Rejected extends Exception {
    private static final long serialVersionUID = 1L;

    final ErrorCode code;

    Rejected(ErrorCode code, String message) {
        super(message);
        this.code = code;
    }
}
