using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading;

internal static class PortableUpdate {
    static string Get(string name) { return Environment.GetEnvironmentVariable("ZROK_UPDATE_" + name); }

    static bool Matches(string path) {
        using (var input = File.OpenRead(path))
        using (var hash = SHA256.Create()) {
            return String.Equals(BitConverter.ToString(hash.ComputeHash(input)).Replace("-", ""),
                Get("HASH"), StringComparison.OrdinalIgnoreCase);
        }
    }

    static Process Launch(string target) {
        var info = new ProcessStartInfo(target);
        info.UseShellExecute = false;
        info.WorkingDirectory = Path.GetDirectoryName(target);
        return Process.Start(info);
    }

    static int Main() {
        try { return Apply(); }
        catch { return 1; }
    }

    static int Apply() {
        string target = Get("TARGET");
        string dir = Path.Combine(Path.GetDirectoryName(target), "data", "updates");
        string pending = Path.Combine(dir, "portable.pending");
        string backup = Path.Combine(dir, "previous.exe");
        string stage = Path.Combine(dir, Guid.Parse(Get("ID")).ToString());
        using (var parent = Process.GetProcessById(Int32.Parse(Get("PARENT")))) {
            if (!Matches(pending)) return 1;
            File.WriteAllText(stage, "waiting");
            if (!parent.WaitForExit(60000) || !File.Exists(stage + ".go")) return 2;
        }

        bool changed = false;
        try {
            // NSIS can still hold the portable file briefly after Electron exits.
            for (int i = 0; i < 120; i++) {
                try {
                    File.Replace(pending, target, backup, true);
                    changed = true;
                    break;
                } catch (IOException) { Thread.Sleep(250); }
                catch (UnauthorizedAccessException) { Thread.Sleep(250); }
            }
            if (!changed || !Matches(target)) throw new IOException();
            using (var child = Launch(target)) {
                // A slow startup is not permission to stop a running service.
                while (!File.Exists(stage + ".ok")) {
                    if (child.WaitForExit(500) && !File.Exists(stage + ".ok")) throw new IOException();
                }
            }
            return 0;
        } catch {
            File.WriteAllText(Path.Combine(dir, "failed"), "failed");
            if (changed) File.Replace(backup, target, null, true);
            Environment.SetEnvironmentVariable("ZROK_UPDATE_ID", null);
            if (File.Exists(target)) Launch(target);
            return 3;
        } finally {
            File.Delete(stage);
            File.Delete(stage + ".go");
            File.Delete(stage + ".ok");
        }
    }
}
