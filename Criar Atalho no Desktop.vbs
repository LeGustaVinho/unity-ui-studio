Option Explicit

Dim fso, shell, rootDir, desktopDir, shortcutPath, shortcut
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
desktopDir = shell.SpecialFolders("Desktop")
shortcutPath = desktopDir & "\Unity UI Studio.lnk"

Set shortcut = shell.CreateShortcut(shortcutPath)
shortcut.TargetPath = "wscript.exe"
shortcut.Arguments = """" & rootDir & "\Unity UI Studio.vbs"""
shortcut.WorkingDirectory = rootDir
shortcut.IconLocation = rootDir & "\packages\desktop\assets\icon.ico, 0"
shortcut.Description = "Unity UI Studio — Figma-like Deterministic uGUI Designer"
shortcut.Save

MsgBox "Atalho 'Unity UI Studio' criado na Area de Trabalho!" & vbCrLf & vbCrLf & "Basta dar dois cliques nele para abrir o aplicativo.", vbInformation, "Unity UI Studio"
