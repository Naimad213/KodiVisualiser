package com.kodivisualizer.core;

/**
 * Converts the start frame of a follower such as KodiPursuit (millimeters right
 * and forward of the start, degrees) to field coordinates (millimeters, degrees).
 * {@code protocol/fixtures/frames.json} holds the app to the same numbers.
 */
public final class StartFrame {
    private final double x;
    private final double y;
    private final double heading;

    public StartFrame(double xMm, double yMm, double headingDegrees) {
        x = xMm;
        y = yMm;
        heading = headingDegrees;
    }

    public double[] toField(double rightMm, double forwardMm) {
        double forward = Math.toRadians(heading);
        double right = forward - Math.PI / 2;
        return new double[] {
                x + rightMm * Math.cos(right) + forwardMm * Math.cos(forward),
                y + rightMm * Math.sin(right) + forwardMm * Math.sin(forward),
        };
    }

    /** The points that are at least {@code {x, y}}, converted. */
    public double[][] toField(double[][] points) {
        double[][] field = new double[points.length][];
        for (int i = 0; i < points.length; i++) {
            double[] point = points[i];
            // A short entry becomes null, which the path drops.
            field[i] = point != null && point.length >= 2 ? toField(point[0], point[1]) : null;
        }
        return field;
    }

    /** A heading in the start frame, as a field heading in degrees. */
    public double heading(double degrees) {
        return heading + degrees;
    }
}
