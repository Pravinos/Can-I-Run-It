using System;
using System.Diagnostics;
using System.IO;

internal static class WindowsLauncher
{
    private static int Main(string[] args)
    {
        foreach (string arg in args)
        {
            if (!arg.Equals("-Offline", StringComparison.OrdinalIgnoreCase) &&
                !arg.Equals("-NoBrowser", StringComparison.OrdinalIgnoreCase))
            {
                Console.Error.WriteLine("Usage: CanIRunIt.exe [-Offline] [-NoBrowser]");
                return 2;
            }
        }

        string projectPath = AppDomain.CurrentDomain.BaseDirectory;
        string scriptPath = Path.Combine(projectPath, "launch.ps1");
        try
        {
            if (!File.Exists(scriptPath))
                throw new FileNotFoundException("Keep CanIRunIt.exe next to launch.ps1.");

            var startInfo = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -ExecutionPolicy RemoteSigned -File \"" + scriptPath + "\" " +
                    string.Join(" ", args),
                WorkingDirectory = projectPath,
                UseShellExecute = false
            };

            Console.Title = "Can I Run It?";
            Console.WriteLine("Starting Can I Run It? Press Ctrl+C here to stop it.");
            // PowerShell and the server also receive Ctrl+C in this shared console.
            Console.CancelKeyPress += (sender, eventArgs) => eventArgs.Cancel = true;
            using (Process launcher = Process.Start(startInfo))
            {
                launcher.WaitForExit();
                if (launcher.ExitCode == 0)
                    return 0;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
        }

        if (args.Length == 0 && !Console.IsInputRedirected)
        {
            Console.Error.WriteLine("Press Enter to close.");
            Console.ReadLine();
        }
        return 1;
    }
}
