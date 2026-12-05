using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

internal static class Program
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)]
    private struct KeyInput { public ushort Key, Scan; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public MouseInput Mouse;
        [FieldOffset(0)] public KeyInput Key;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint Type; public InputData Data; }

    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr handle, uint kind);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point position);

    private static readonly Dictionary<ushort, bool> HeldKeys = new Dictionary<ushort, bool>();
    private static readonly HashSet<int> HeldButtons = new HashSet<int>();
    private static readonly HashSet<IntPtr> ProtectedWindows = new HashSet<IntPtr>();
    private static readonly uint[] Down = { 0x02, 0x20, 0x08 };
    private static readonly uint[] Up = { 0x04, 0x40, 0x10 };
    private static readonly Input[] Packet = new Input[1];
    private static readonly int InputSize = Marshal.SizeOf(typeof(Input));

    private static void Mouse(int x, int y, uint data, uint flags)
    {
        Packet[0] = new Input { Data = new InputData { Mouse = new MouseInput { X = x, Y = y, Data = data, Flags = flags } } };
        SendInput(1, Packet, InputSize);
    }

    private static void Key(ushort key, bool extended, bool down)
    {
        Packet[0] = new Input { Type = 1, Data = new InputData { Key = new KeyInput {
            Key = key, Flags = (extended ? 1u : 0u) | (down ? 0u : 2u)
        } } };
        SendInput(1, Packet, InputSize);
    }

    private static bool IsProtected(IntPtr handle)
    {
        return ProtectedWindows.Contains(handle) || ProtectedWindows.Contains(GetAncestor(handle, 2));
    }

    private static bool Move(int x, int y)
    {
        Point point = new Point { X = x, Y = y };
        if (IsProtected(WindowFromPoint(point))) return false;
        int left = GetSystemMetrics(76), top = GetSystemMetrics(77);
        int width = GetSystemMetrics(78), height = GetSystemMetrics(79);
        if (width <= 1 || height <= 1 || x < left || x >= left + width || y < top || y >= top + height) return false;
        int absoluteX = (int)(((long)(x - left) * 65536 + 32768) / width);
        int absoluteY = (int)(((long)(y - top) * 65536 + 32768) / height);
        Mouse(absoluteX, absoluteY, 0, 0xC001);
        return true;
    }

    private static void Release()
    {
        foreach (var key in HeldKeys) Key(key.Key, key.Value, false);
        foreach (int button in HeldButtons) Mouse(0, 0, 0, Up[button]);
        HeldKeys.Clear();
        HeldButtons.Clear();
    }

    private static void Handle(string line)
    {
        string[] words = line.Split(',');
        int x, y, button, vertical, horizontal;
        ushort key;
        long hwnd;
        switch (words[0])
        {
            case "protect":
                if (words.Length == 2 && long.TryParse(words[1], out hwnd) && hwnd != 0)
                    ProtectedWindows.Add(new IntPtr(hwnd));
                break;
            case "move":
                if (words.Length == 3 && int.TryParse(words[1], out x) && int.TryParse(words[2], out y)) Move(x, y);
                break;
            case "button":
                if (words.Length != 5 || !int.TryParse(words[1], out x) || !int.TryParse(words[2], out y) ||
                    !int.TryParse(words[3], out button) || button < 0 || button >= Up.Length) break;
                if (words[4] == "1" && Move(x, y))
                {
                    if (HeldButtons.Add(button)) Mouse(0, 0, 0, Down[button]);
                }
                else if (words[4] == "0" && HeldButtons.Remove(button))
                {
                    Move(x, y);
                    Mouse(0, 0, 0, Up[button]);
                }
                break;
            case "wheel":
                if (words.Length == 5 && int.TryParse(words[1], out x) && int.TryParse(words[2], out y) &&
                    int.TryParse(words[3], out vertical) && int.TryParse(words[4], out horizontal) && Move(x, y))
                {
                    if (vertical != 0) Mouse(0, 0, unchecked((uint)vertical), 0x0800);
                    if (horizontal != 0) Mouse(0, 0, unchecked((uint)horizontal), 0x1000);
                }
                break;
            case "key":
                if (words.Length != 4 || !ushort.TryParse(words[1], out key) || key == 0 || key > 254) break;
                bool extended = words[2] == "1";
                if (words[3] == "1" && !IsProtected(GetForegroundWindow()))
                {
                    HeldKeys[key] = extended;
                    Key(key, extended, true);
                }
                else if (words[3] == "0" && HeldKeys.Remove(key)) Key(key, extended, false);
                break;
            case "release":
                Release();
                break;
        }
    }

    private static int Main()
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
                if (line.Length <= 128) Handle(line);
            return 0;
        }
        finally { Release(); }
    }
}
