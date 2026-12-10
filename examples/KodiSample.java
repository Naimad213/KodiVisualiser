package org.firstinspires.ftc.teamcode;

import com.kodivisualizer.Config;
import com.kodivisualizer.KodiVisualizer;
import com.pedropathing.follower.Follower;
import com.pedropathing.math.Pose;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.pedro.Constants;

/**
 * Shows the robot in KodiVisualizer and a value you can change while it runs.
 * Copy this file into TeamCode. It uses the Constants class of the Pedro
 * Pathing quickstart to build the follower.
 *
 * Open http://192.168.43.1:8080/kodi while the OpMode is running.
 */
@Config
@TeleOp(name = "KodiVisualizer sample")
public class KodiSample extends LinearOpMode {
    /** Edit this in the app's Config tab. */
    public static double driveScale = 0.5;
    public static boolean showPose = true;

    @Override
    public void runOpMode() {
        Follower follower = Constants.create(hardwareMap);
        waitForStart();

        while (opModeIsActive()) {
            follower.update();

            if (showPose) {
                // Pedro works in inches; KodiVisualizer draws in millimeters.
                Pose pose = follower.pose();
                KodiVisualizer.pose(pose.x() * 25.4, pose.y() * 25.4, pose.heading());
            }
            KodiVisualizer.put("drive scale", driveScale);
            KodiVisualizer.put("forward stick", -gamepad1.left_stick_y * driveScale);

            // Call once per loop. It sends what was set above, and it also lets
            // this thread see the values you edited in the app.
            KodiVisualizer.update();
        }
    }
}
