/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | GamepadState: add clamped stick, trigger, and button wire state.
 * - 2026-12-28 | e821358 | pre-release | neutral: detect resting pad state for late-frame and rest gating.
 */
package com.kodivisualizer.core;

import java.util.Locale;

/**
 * What the app's gamepad looks like at one moment. Sticks go from -1 to 1 with
 * up negative, as in the FTC SDK, and triggers from 0 to 1.
 */
public final class GamepadState {
    // The bits of `buttons`, in the protocol's order.
    public static final int A = 1;
    public static final int B = 1 << 1;
    public static final int X = 1 << 2;
    public static final int Y = 1 << 3;
    public static final int LEFT_BUMPER = 1 << 4;
    public static final int RIGHT_BUMPER = 1 << 5;
    public static final int BACK = 1 << 6;
    public static final int START = 1 << 7;
    public static final int LEFT_STICK_BUTTON = 1 << 8;
    public static final int RIGHT_STICK_BUTTON = 1 << 9;
    public static final int DPAD_UP = 1 << 10;
    public static final int DPAD_DOWN = 1 << 11;
    public static final int DPAD_LEFT = 1 << 12;
    public static final int DPAD_RIGHT = 1 << 13;
    public static final int GUIDE = 1 << 14;
    /** Every bit that means something. */
    static final int ALL_BUTTONS = (1 << 15) - 1;

    /** Nothing touched. */
    static final GamepadState REST = new GamepadState(0, 0, 0, 0, 0, 0, 0);

    public final float leftStickX;
    public final float leftStickY;
    public final float rightStickX;
    public final float rightStickY;
    public final float leftTrigger;
    public final float rightTrigger;
    public final int buttons;

    /** Values out of range are clamped. */
    public GamepadState(double leftStickX, double leftStickY, double rightStickX, double rightStickY,
                        double leftTrigger, double rightTrigger, int buttons) {
        this.leftStickX = clamp(leftStickX, -1);
        this.leftStickY = clamp(leftStickY, -1);
        this.rightStickX = clamp(rightStickX, -1);
        this.rightStickY = clamp(rightStickY, -1);
        this.leftTrigger = clamp(leftTrigger, 0);
        this.rightTrigger = clamp(rightTrigger, 0);
        this.buttons = buttons & ALL_BUTTONS;
    }

    private static float clamp(double value, double min) {
        // Not a number would pass through min() and max(); it must not reach a motor.
        return Double.isNaN(value) ? 0 : (float) Math.max(min, Math.min(1, value));
    }

    /** Whether a button, one of the constants above, is held. */
    public boolean pressed(int button) {
        return (buttons & button) != 0;
    }

    /** Whether nothing is touched. */
    boolean neutral() {
        return leftStickX == 0 && leftStickY == 0 && rightStickX == 0 && rightStickY == 0
                && leftTrigger == 0 && rightTrigger == 0 && buttons == 0;
    }

    @Override
    public String toString() {
        return String.format(Locale.ROOT, "L %.2f %.2f R %.2f %.2f T %.2f %.2f buttons %d", leftStickX, leftStickY,
                rightStickX, rightStickY, leftTrigger, rightTrigger, buttons);
    }
}
