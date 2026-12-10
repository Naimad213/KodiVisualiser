package com.kodivisualizer.core;

import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonPrimitive;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.regex.Pattern;

/**
 * How field values travel, and which patch values are accepted. The same rules
 * as {@code visualizer/src/protocol/values.ts}; both are tested against
 * {@code protocol/fixtures/values.json}.
 */
final class Values {
    private static final Pattern WHOLE = Pattern.compile("-?\\d+");
    private static final BigInteger LONG_MIN = BigInteger.valueOf(Long.MIN_VALUE);
    private static final BigInteger LONG_MAX = BigInteger.valueOf(Long.MAX_VALUE);

    private Values() {
    }

    /** The wire form of a field's current value. */
    static JsonElement toWire(Object value) {
        if (value == null) {
            return JsonNull.INSTANCE;
        }
        if (value instanceof Boolean) {
            return new JsonPrimitive((Boolean) value);
        }
        if (value instanceof Long) {
            return new JsonPrimitive(value.toString());
        }
        if (value instanceof Float || value instanceof Double) {
            double number = ((Number) value).doubleValue();
            if (Double.isNaN(number) || Double.isInfinite(number)) {
                return new JsonPrimitive(value.toString());
            }
            // A Float keeps its own shortest form: 0.1f is sent as 0.1.
            return new JsonPrimitive((Number) value);
        }
        if (value instanceof Number) {
            return new JsonPrimitive((Number) value);
        }
        if (value instanceof Enum) {
            return new JsonPrimitive(((Enum<?>) value).name());
        }
        return new JsonPrimitive(value.toString());
    }

    /**
     * The Java value to store for a patch.
     *
     * @param type    the protocol type of the field
     * @param target  the field's declared class
     * @param min     smallest accepted int
     * @param max     largest accepted int
     */
    static Object fromWire(FieldType type, Class<?> target, int min, int max, JsonElement element)
            throws Rejected {
        if (element == null || !element.isJsonPrimitive()) {
            throw badType("Expected a value.");
        }
        JsonPrimitive value = element.getAsJsonPrimitive();
        switch (type) {
            case BOOLEAN:
                if (!value.isBoolean()) {
                    throw badType("Expected true or false.");
                }
                return value.getAsBoolean();
            case INT:
                return toInt(target, min, max, value);
            case LONG:
                return toLong(value);
            case FLOAT:
            case DOUBLE:
                return toDecimal(type, value);
            case STRING:
                if (!value.isString()) {
                    throw badType("Expected text.");
                }
                return value.getAsString();
            case ENUM:
                if (!value.isString()) {
                    throw badType("Expected one of the options.");
                }
                for (Object option : target.getEnumConstants()) {
                    if (((Enum<?>) option).name().equals(value.getAsString())) {
                        return option;
                    }
                }
                throw new Rejected(ErrorCode.BAD_OPTION,
                        "\"" + value.getAsString() + "\" is not one of the options.");
            default:
                throw badType("Unsupported field.");
        }
    }

    private static Object toInt(Class<?> target, int min, int max, JsonPrimitive value)
            throws Rejected {
        if (!value.isNumber()) {
            throw badType("Expected a whole number.");
        }
        BigDecimal number = decimal(value.getAsString());
        if (number == null || number.signum() != 0 && number.stripTrailingZeros().scale() > 0) {
            throw badType("Expected a whole number.");
        }
        if (number.compareTo(BigDecimal.valueOf(min)) < 0
                || number.compareTo(BigDecimal.valueOf(max)) > 0) {
            throw new Rejected(ErrorCode.OUT_OF_RANGE, "Must be from " + min + " to " + max + ".");
        }
        int result = number.intValue();
        if (target == byte.class || target == Byte.class) {
            return (byte) result;
        }
        if (target == short.class || target == Short.class) {
            return (short) result;
        }
        return result;
    }

    private static Object toLong(JsonPrimitive value) throws Rejected {
        if (!value.isString() || !WHOLE.matcher(value.getAsString()).matches()) {
            throw badType("Expected a whole number.");
        }
        String text = value.getAsString();
        // Longer than any long; do not build a huge BigInteger from it.
        if (text.length() > 40) {
            throw new Rejected(ErrorCode.OUT_OF_RANGE, "Too large for a long.");
        }
        BigInteger number = new BigInteger(text);
        if (number.compareTo(LONG_MIN) < 0 || number.compareTo(LONG_MAX) > 0) {
            throw new Rejected(ErrorCode.OUT_OF_RANGE, "Too large for a long.");
        }
        return number.longValue();
    }

    private static Object toDecimal(FieldType type, JsonPrimitive value) throws Rejected {
        double number;
        if (value.isString()) {
            String text = value.getAsString();
            if (!text.equals("NaN") && !text.equals("Infinity") && !text.equals("-Infinity")) {
                throw badType("Expected a number.");
            }
            number = Double.parseDouble(text);
        } else if (value.isNumber()) {
            number = value.getAsDouble();
            double limit = type == FieldType.FLOAT ? Float.MAX_VALUE : Double.MAX_VALUE;
            if (!(Math.abs(number) <= limit)) {
                throw new Rejected(ErrorCode.OUT_OF_RANGE, "Too large for a " + type.wireName() + ".");
            }
        } else {
            throw badType("Expected a number.");
        }
        if (type == FieldType.FLOAT) {
            return (float) number;
        }
        return number;
    }

    private static BigDecimal decimal(String text) {
        try {
            return new BigDecimal(text);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static Rejected badType(String message) {
        return new Rejected(ErrorCode.BAD_TYPE, message);
    }
}
