/*
 * MOD LOG
 * - 2026-12-28 | 09b2ffe | pre-release | setControl: forget cached OpMode list on reattach so fresh list sends.
 * - 2026-12-28 | dc6a35d | pre-release | changed: call opModeMoved before publishOpModes to zero gamepads fast.
 */
package com.kodivisualizer.core;

/**
 * Joins the OpMode control, which the robot app supplies late, to the hub, which
 * is created when the server starts. Either may arrive first.
 */
final class OpModeLink {
    private volatile OpModeControl control;
    private volatile Hub hub;

    OpModeControl control() {
        return control;
    }

    void setControl(OpModeControl control) {
        this.control = control;
        Hub current = hub;
        if (current != null) {
            current.forgetOpModes();
        }
        changed();
    }

    void attach(Hub hub) {
        this.hub = hub;
    }

    /** The list or the state changed; tell the apps. */
    void changed() {
        Hub current = hub;
        if (current != null) {
            current.opModeMoved();
            current.publishOpModes();
        }
    }
}
