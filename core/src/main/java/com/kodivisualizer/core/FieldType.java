package com.kodivisualizer.core;

import java.util.Locale;

/** The value types of the protocol. */
public enum FieldType {
    BOOLEAN, INT, LONG, FLOAT, DOUBLE, STRING, ENUM;

    public String wireName() {
        return name().toLowerCase(Locale.ROOT);
    }
}
