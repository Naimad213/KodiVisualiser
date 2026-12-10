package com.kodivisualizer.core;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class OriginsTest {
    private static final String ROBOT = "192.168.43.1:8030";

    @Test
    public void allowsProgramsThatAreNotBrowsers() {
        assertTrue(Origins.allowed(null, ROBOT));
    }

    @Test
    public void allowsPagesOnThisComputer() {
        assertTrue(Origins.allowed("http://localhost:5173", ROBOT));
        assertTrue(Origins.allowed("http://127.0.0.1:4173", ROBOT));
        assertTrue(Origins.allowed("http://[::1]:5173", ROBOT));
    }

    @Test
    public void allowsTheRobotsOwnPage() {
        assertTrue(Origins.allowed("http://192.168.43.1:8080", ROBOT));
        assertTrue(Origins.allowed("http://10.0.0.5:8080", "10.0.0.5:8030"));
        assertTrue(Origins.allowed("http://172.20.1.2:8080", "172.20.1.2:8030"));
    }

    @Test
    public void refusesEverythingElse() {
        String[] origins = {
                "null",
                "",
                "file://",
                "https://example.com",
                "http://evil.test:8080",
                "http://192.168.43.2:8080",
                "http://192.168.43.1",
                "http://192.168.43.1:80",
                "https://192.168.43.1:8080",
                "http://8.8.8.8:8080",
                "http://172.32.0.1:8080",
                "http://localhost.evil.test",
                "http://127.0.0.1.evil.test",
        };
        for (String origin : origins) {
            assertFalse(origin, Origins.allowed(origin, ROBOT));
        }
        // A name that resolves to the robot: the Host header is that name.
        assertFalse(Origins.allowed("http://robot.evil.test:8080", "robot.evil.test:8030"));
        assertFalse(Origins.allowed("http://8.8.8.8:8080", "8.8.8.8:8030"));
        assertFalse(Origins.allowed("http://192.168.43.1:8080", null));
    }
}
