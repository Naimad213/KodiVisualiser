package org.firstinspires.ftc.teamcode;

import com.kodivisualizer.Config;
import com.kodivisualizer.KodiVisualizer;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;

import org.firstinspires.ftc.teamcode.kodi.utils.MotionState;
import org.firstinspires.ftc.teamcode.kodi.utils.PathStatus;
import org.firstinspires.ftc.teamcode.kodi.utils.Point;
import org.firstinspires.ftc.teamcode.templates.MyRobot;

/**
 * Shows a KodiPursuit robot in KodiVisualizer: its pose on the field, its raw and
 * filtered speed for the Tune tab, and a value you can change while it runs.
 * Copy this file into TeamCode next to MyRobot (and the files MyRobot needs).
 *
 * Open http://192.168.43.1:8080/kodi while the OpMode is running.
 */
@Config
@Autonomous(name = "KodiVisualizer sample", group = "Kodi")
public class KodiSample extends LinearOpMode {
    /** Edit this in the app's Config tab. */
    public static boolean showPose = true;

    @Override
    public void runOpMode() {
        MyRobot bot = new MyRobot(hardwareMap, telemetry);
        // Where you place the robot on the field, in millimeters and degrees.
        // The app's exported code has this line too.
        KodiVisualizer.startAt(900, 300, 90);
        try {
            while (!isStarted() && !isStopRequested()) {
                bot.initLoop();
                idle();
            }
            if (opModeIsActive()) bot.kodiPursuit.goTo(0, 1000).goTo(600, 1000, 90).execute();

            while (opModeIsActive() && !bot.kodiPursuit.finished()) {
                bot.update();
                if (bot.kodiPursuit.status() == PathStatus.NOT_TUNED) {
                    idle();
                    continue;
                }

                // KodiPursuit works in millimeters from where the robot started.
                if (showPose) {
                    Point p = bot.robot.pose();
                    KodiVisualizer.poseFromStart(p.x, p.y, p.theta);
                }
                MotionState m = bot.robot.motion();
                KodiVisualizer.put("rawSpeed", Math.hypot(m.vx, m.vy));
                KodiVisualizer.put("filteredSpeed", Math.hypot(m.fvx, m.fvy));

                // Call once per loop. It sends what was set above, and it also lets
                // this thread see the values you edited in the app.
                KodiVisualizer.update();
                idle();
            }
        } finally {
            bot.shutdown();
        }
    }
}
