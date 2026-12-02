// Read-only snapshot helper for Warcraft III x64 3.0.1.24371.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal sealed class CreepSpotProbe : IDisposable {
    const int MaxSpots = 512, Budget = 2 * 1024 * 1024;
    readonly Handle process;
    readonly ulong module;
    readonly Dictionary<ulong, int> spotIds = new Dictionary<ulong, int>();
    int bytes;

    public static int Main(string[] args) {
        try {
            if (IntPtr.Size != 8 || args.Length != 3) throw new ArgumentException("Expected x64 and PID, creation FILETIME, executable.");
            using (var probe = new CreepSpotProbe(int.Parse(args[0]), long.Parse(args[1]), args[2])) {
                var json = new JavaScriptSerializer();
                string command;
                for (int i = 0; i < 128 && (command = Console.ReadLine()) != null; i++) {
                    if (command != "snapshot") throw new ArgumentException("Unexpected command.");
                    Console.WriteLine(json.Serialize(probe.Snapshot()));
                }
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }

    CreepSpotProbe(int pid, long creation, string executable) {
        process = Native.OpenProcess(0x410, false, pid); // QUERY_INFORMATION | VM_READ
        try {
            if (process.IsInvalid) throw Error("OpenProcess");
            VerifyIdentity(creation, Path.GetFullPath(executable));
            module = FindModule(executable);
            byte[] dos = Read(module, 64);
            uint offset = U32(dos, 60);
            if (BitConverter.ToUInt16(dos, 0) != 0x5a4d || offset > 1048576) throw new InvalidDataException("Not a supported image.");
            byte[] pe = Read(module + offset, 96);
            if (U32(pe, 0) != 0x4550 || BitConverter.ToUInt16(pe, 4) != 0x8664 || U32(pe, 8) != 0x6ad67f77 ||
                BitConverter.ToUInt16(pe, 24) != 0x20b || U32(pe, 80) != 0xe1ee000)
                throw new InvalidDataException("Unsupported Warcraft image; expected x64 build 24371.");
        } catch {
            process.Dispose();
            throw;
        }
    }

    object Snapshot() {
        bytes = 0;
        CheckAlive();
        ulong cell = module + 0xded06a8, rootCell = module + 0x3019c68;
        byte[] list = Read(cell, 24);
        uint count = U32(list, 0);
        ulong array = U64(list, 16);
        if (count > MaxSpots) throw new InvalidDataException("Synthetic spot limit exceeded.");
        var spots = new List<object>();
        float? distanceSquared = Finite(list, 4);
        if (count == 0) {
            if (!Read(cell, 24).SequenceEqual(list)) throw new InvalidDataException("Empty spot list changed during the read.");
            return new {count, distanceSquared, spots};
        }

        byte[] pointers = Read(array, (int)count * 8);
        ulong root = U64(Read(rootCell, 8), 0);
        byte[] tables = Read(root, 0x70);
        for (int i = 0; i < count; i++) {
            ulong pointer = U64(pointers, i * 8);
            byte[] spot = Read(pointer, 0xf0);
            if (U64(spot, 0) != module + 0x299cef8 || U32(spot, 0x5c) != 12)
                throw new InvalidDataException("Spot vtable or capacity changed.");
            var members = new List<object>();
            for (int slot = 0; slot < 12; slot++) {
                int offset = 0x60 + slot * 12;
                uint index = U32(spot, offset), birth = U32(spot, offset + 4);
                if ((index & birth) != uint.MaxValue) members.Add(Member(tables, slot, index, birth));
            }
            if (members.Count != U32(spot, 0x58) || !Read(pointer, 0xf0).Skip(0x58).SequenceEqual(spot.Skip(0x58)))
                throw new InvalidDataException("Spot membership was not stable during the read.");
            int id;
            if (!spotIds.TryGetValue(pointer, out id)) spotIds[pointer] = id = spotIds.Count + 1;
            spots.Add(new {id, members});
        }
        byte[] end = Read(cell, 24);
        byte[] currentTables = Read(root, 0x70);
        if (U32(end, 0) != count || U64(end, 16) != array || !Read(array, pointers.Length).SequenceEqual(pointers) ||
            U64(Read(rootCell, 8), 0) != root || U64(currentTables, 0x18) != U64(tables, 0x18) || U64(currentTables, 0x50) != U64(tables, 0x50))
            throw new InvalidDataException("Spot list or presence table changed during the read.");
        CheckAlive();
        return new {count, distanceSquared, spots};
    }

    object Member(byte[] tables, int slot, uint index, uint birth) {
        string type = null;
        float? x = null, y = null;
        ulong wrapper = Resolve(tables, index, birth);
        if (wrapper != 0) {
            ulong unit = U64(Read(wrapper + 0x90, 8), 0);
            if (IsUserPointer(unit)) {
                byte[] head = Read(unit, 0x74);
                if (U64(head, 0) == module + 0x281eaf8) {
                    uint raw = U32(head, 0x70);
                    type = new string(new[] {(char)(raw >> 24), (char)((raw >> 16) & 255), (char)((raw >> 8) & 255), (char)(raw & 255)});
                    byte[] reference = Read(unit + 0x4a8, 8);
                    uint positionIndex = U32(reference, 0), positionBirth = U32(reference, 4);
                    ulong agent = Resolve(tables, positionIndex, positionBirth);
                    if (agent != 0) {
                        byte[] position = Read(agent + 0xd0, 8);
                        if (Resolve(tables, positionIndex, positionBirth) != agent || !Read(unit + 0x4a8, 8).SequenceEqual(reference))
                            throw new InvalidDataException("Member position changed identity during the read.");
                        x = Finite(position, 0); y = Finite(position, 4);
                    }
                }
            }
            if (Resolve(tables, index, birth) != wrapper || U64(Read(wrapper + 0x90, 8), 0) != unit)
                throw new InvalidDataException("Member changed identity during the read.");
        }
        return new {slot, index, birth, type, x, y};
    }

    ulong Resolve(byte[] tables, uint index, uint birth) {
        bool secondary = (index & 0x80000000u) != 0;
        uint slot = index & 0x7fffffffu;
        if (slot >= U32(tables, secondary ? 0x68 : 0x30)) return 0;
        ulong cell = U64(tables, secondary ? 0x50 : 0x18) + slot * 16UL;
        byte[] entry = Read(cell, 16);
        ulong agent = U64(entry, 8);
        if (U32(entry, 0) != 0xfffffffeu || !IsUserPointer(agent)) return 0;
        if (U32(Read(agent + 0x24, 4), 0) != birth || !Read(cell, 16).SequenceEqual(entry)) return 0;
        return agent;
    }

    void VerifyIdentity(long creation, string executable) {
        long created, exited, kernel, user;
        var actual = new StringBuilder(32768);
        int size = actual.Capacity;
        if (!Native.GetProcessTimes(process, out created, out exited, out kernel, out user) ||
            !Native.QueryFullProcessImageName(process, 0, actual, ref size)) throw Error("Process identity");
        if (created != creation || !SamePath(actual.ToString(), executable))
            throw new InvalidOperationException("Opened process does not match the spawned client.");
        Handle token;
        if (!Native.OpenProcessToken(process, 8, out token)) throw Error("OpenProcessToken");
        using (token) using (var owner = new WindowsIdentity(token.DangerousGetHandle())) using (var reader = WindowsIdentity.GetCurrent()) {
            if (!owner.User.Equals(reader.User)) throw new InvalidOperationException("Different process owner.");
        }
        CheckAlive();
    }

    ulong FindModule(string executable) {
        uint size;
        var modules = new IntPtr[1024];
        if (!Native.EnumProcessModulesEx(process, modules, (uint)(modules.Length * 8), out size, 2) || size > modules.Length * 8)
            throw Error("EnumProcessModulesEx");
        var name = new StringBuilder(32768);
        for (int i = 0; i < size / 8; i++) {
            uint length = Native.GetModuleFileNameEx(process, modules[i], name, name.Capacity);
            if (length != 0 && length < name.Capacity && SamePath(name.ToString(), executable)) return (ulong)modules[i].ToInt64();
        }
        throw new InvalidDataException("Warcraft main module not found.");
    }

    byte[] Read(ulong address, int length) {
        if (length <= 0 || length > Budget - bytes || !IsUserPointer(address) || !IsUserPointer(address + (uint)length - 1))
            throw new InvalidDataException("Invalid or over-budget read.");
        for (ulong at = address, end = address + (uint)length; at < end;) {
            Native.Region region;
            int size = Marshal.SizeOf(typeof(Native.Region));
            if (Native.VirtualQueryEx(process, new IntPtr((long)at), out region, (UIntPtr)size).ToUInt64() != (ulong)size)
                throw Error("VirtualQueryEx");
            uint flags = region.Protection & 255;
            if (region.State != 0x1000 || (region.Type != 0x20000 && region.Type != 0x40000 && region.Type != 0x1000000) ||
                (region.Protection & 0x100) != 0 ||
                (flags != 2 && flags != 4 && flags != 8 && flags != 0x20 && flags != 0x40 && flags != 0x80))
                throw new InvalidDataException("Non-readable or guarded extent; no fallback.");
            ulong next = (ulong)region.BaseAddress.ToInt64() + region.Size.ToUInt64();
            if (next <= at) throw new InvalidDataException("Invalid memory extent.");
            at = next;
        }
        var result = new byte[length];
        UIntPtr actual;
        bytes += length;
        if (!Native.ReadProcessMemory(process, new IntPtr((long)address), result, (UIntPtr)length, out actual) || actual.ToUInt64() != (ulong)length)
            throw Error("ReadProcessMemory");
        return result;
    }

    void CheckAlive() {
        uint code;
        if (!Native.GetExitCodeProcess(process, out code) || code != 259) throw new InvalidOperationException("The spawned Warcraft client exited.");
    }
    public void Dispose() { process.Dispose(); }
    static bool SamePath(string a, string b) { return String.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase); }
    static bool IsUserPointer(ulong address) { return address >= 65536 && address <= 0x7fffffffffff; }
    static float? Finite(byte[] data, int at) { float v = BitConverter.ToSingle(data, at); return float.IsNaN(v) || float.IsInfinity(v) ? (float?)null : v; }
    static uint U32(byte[] b, int i) { return BitConverter.ToUInt32(b, i); }
    static ulong U64(byte[] b, int i) { return BitConverter.ToUInt64(b, i); }
    static Win32Exception Error(string operation) { return new Win32Exception(Marshal.GetLastWin32Error(), operation + " failed."); }

    sealed class Handle : SafeHandleZeroOrMinusOneIsInvalid {
        Handle() : base(true) {}
        protected override bool ReleaseHandle() { return Native.CloseHandle(handle); }
    }
    static class Native {
        [StructLayout(LayoutKind.Sequential)] public struct Region {
            public IntPtr BaseAddress, AllocationBase;
            public uint AllocationProtection;
            public UIntPtr Size;
            public uint State, Protection, Type;
        }
        [DllImport("kernel32.dll", SetLastError=true)] public static extern Handle OpenProcess(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetProcessTimes(Handle h, out long creation, out long exit, out long kernel, out long user);
        [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetExitCodeProcess(Handle h, out uint code);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool QueryFullProcessImageName(Handle h, int flags, StringBuilder path, ref int length);
        [DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenProcessToken(Handle h, uint flags, out Handle token);
        [DllImport("psapi.dll", SetLastError=true)] public static extern bool EnumProcessModulesEx(Handle h, [Out] IntPtr[] modules, uint length, out uint size, uint filter);
        [DllImport("psapi.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern uint GetModuleFileNameEx(Handle h, IntPtr module, StringBuilder path, int length);
        [DllImport("kernel32.dll", SetLastError=true)] public static extern UIntPtr VirtualQueryEx(Handle h, IntPtr address, out Region region, UIntPtr length);
        [DllImport("kernel32.dll", SetLastError=true)] public static extern bool ReadProcessMemory(Handle h, IntPtr address, [Out] byte[] data, UIntPtr length, out UIntPtr read);
    }
}
