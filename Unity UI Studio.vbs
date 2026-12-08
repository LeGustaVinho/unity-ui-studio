Option Explicit

Dim fso, shell, rootDir, electronExe, webDist, bridgeDist, desktopDist, cmdPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
electronExe = rootDir & "\node_modules\electron\dist\electron.exe"
webDist = rootDir & "\packages\web-editor\dist\index.html"
bridgeDist = rootDir & "\packages\bridge-server\dist\server.js"
desktopDist = rootDir & "\packages\desktop\dist\main.cjs"
cmdPath = rootDir & "\Unity UI Studio.cmd"

' If everything is already built, launch Electron GUI directly (1 = SW_SHOWNORMAL, no console window)
If fso.FileExists(electronExe) And fso.FileExists(webDist) And fso.FileExists(bridgeDist) And fso.FileExists(desktopDist) Then
  shell.CurrentDirectory = rootDir
  shell.Run """" & electronExe & """ """ & rootDir & "\packages\desktop""", 1, False
Else
  ' First-time setup (install / build): show progress window once, then launch app
  shell.Run "cmd.exe /c """ & cmdPath & """", 1, False
End If
