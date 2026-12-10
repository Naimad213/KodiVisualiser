package com.kodivisualizer.core;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Which web pages may open a socket. Browsers name the page in the
 * {@code Origin} header; without this check any website open on a laptop on the
 * robot's Wi-Fi could change values.
 */
final class Origins {
    /** The port the robot controller's own web server uses. */
    private static final int ROBOT_WEB_PORT = 8080;
    private static final Pattern IPV4 =
            Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})");

    private Origins() {
    }

    /**
     * @param origin the {@code Origin} header, or null when there is none
     * @param host   the {@code Host} header of the same request
     */
    static boolean allowed(String origin, String host) {
        if (origin == null) {
            // Not a browser.
            return true;
        }
        URI uri;
        try {
            uri = new URI(origin);
        } catch (URISyntaxException e) {
            return false;
        }
        String name = uri.getHost();
        String scheme = uri.getScheme();
        if (name == null || !("http".equals(scheme) || "https".equals(scheme))) {
            return false;
        }
        if (name.equalsIgnoreCase("localhost") || name.equals("127.0.0.1") || name.equals("[::1]")) {
            return true;
        }
        // The robot's own page. Only an IP literal is accepted, so a website
        // cannot point its own name at the robot (DNS rebinding).
        return "http".equals(scheme)
                && uri.getPort() == ROBOT_WEB_PORT
                && isPrivateIpv4(name)
                && host != null
                && name.equals(withoutPort(host));
    }

    private static String withoutPort(String host) {
        int colon = host.lastIndexOf(':');
        return colon < 0 ? host : host.substring(0, colon);
    }

    private static boolean isPrivateIpv4(String name) {
        Matcher match = IPV4.matcher(name);
        if (!match.matches()) {
            return false;
        }
        int[] part = new int[4];
        for (int i = 0; i < 4; i++) {
            part[i] = Integer.parseInt(match.group(i + 1));
            if (part[i] > 255) {
                return false;
            }
        }
        return part[0] == 10
                || part[0] == 172 && part[1] >= 16 && part[1] <= 31
                || part[0] == 192 && part[1] == 168;
    }
}
