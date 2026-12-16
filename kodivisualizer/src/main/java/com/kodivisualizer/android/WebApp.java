package com.kodivisualizer.android;

import android.content.res.AssetManager;

import com.kodivisualizer.core.Engine;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.WebHandlerManager;

import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

import fi.iki.elonen.NanoHTTPD;

/** Serves the built app from the robot controller's web server under /kodi/. */
final class WebApp {
    private static final String ROOT = "kodi";

    private WebApp() {
    }

    static void register(AssetManager assets, WebHandlerManager manager) {
        try {
            register(assets, manager, ROOT);
        } catch (IOException e) {
            RobotLog.ww("KodiVisualizer", "%s", "could not serve the web app: " + e);
            return;
        }
        manager.register("/" + ROOT + "/", file(assets, ROOT + "/index.html"));
        // Without the slash the page's relative addresses would miss.
        manager.register("/" + ROOT, new WebHandler() {
            @Override
            public NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession session) {
                if (!Engine.INSTANCE.isEnabled()) {
                    return notFound();
                }
                NanoHTTPD.Response response = NanoHTTPD.newFixedLengthResponse(
                        NanoHTTPD.Response.Status.REDIRECT, NanoHTTPD.MIME_PLAINTEXT, "");
                response.addHeader("Location", "/" + ROOT + "/");
                return response;
            }
        });
    }

    private static void register(AssetManager assets, WebHandlerManager manager, String path)
            throws IOException {
        String[] children = assets.list(path);
        if (children == null || children.length == 0) {
            manager.register("/" + path, file(assets, path));
            return;
        }
        for (String child : children) {
            register(assets, manager, path + "/" + child);
        }
    }

    private static WebHandler file(final AssetManager assets, final String path) {
        return new WebHandler() {
            @Override
            public NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession session)
                    throws IOException {
                if (!Engine.INSTANCE.isEnabled()
                        || session.getMethod() != NanoHTTPD.Method.GET) {
                    return notFound();
                }
                byte[] content = read(assets, path);
                NanoHTTPD.Response response = NanoHTTPD.newFixedLengthResponse(
                        NanoHTTPD.Response.Status.OK, mimeType(path),
                        new ByteArrayInputStream(content), content.length);
                // Files under assets/ carry a hash of their content in the name.
                response.addHeader("Cache-Control", path.startsWith(ROOT + "/assets/")
                        ? "max-age=31536000, immutable"
                        : "no-cache");
                response.addHeader("X-Frame-Options", "DENY");
                response.addHeader("Content-Security-Policy", "frame-ancestors 'none'");
                response.addHeader("X-Content-Type-Options", "nosniff");
                return response;
            }
        };
    }

    private static NanoHTTPD.Response notFound() {
        return NanoHTTPD.newFixedLengthResponse(
                NanoHTTPD.Response.Status.NOT_FOUND, NanoHTTPD.MIME_PLAINTEXT, "Not found");
    }

    private static byte[] read(AssetManager assets, String path) throws IOException {
        try (InputStream in = assets.open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = in.read(buffer)) >= 0) {
                out.write(buffer, 0, count);
            }
            return out.toByteArray();
        }
    }

    private static String mimeType(String path) {
        String extension = path.substring(path.lastIndexOf('.') + 1);
        switch (extension) {
            case "html":
                return "text/html; charset=utf-8";
            case "js":
                return "text/javascript; charset=utf-8";
            case "css":
                return "text/css; charset=utf-8";
            case "svg":
                return "image/svg+xml";
            case "webp":
                return "image/webp";
            case "png":
                return "image/png";
            case "woff2":
                return "font/woff2";
            case "ttf":
                return "font/ttf";
            case "json":
                return "application/json";
            default:
                return "text/plain; charset=utf-8";
        }
    }
}
