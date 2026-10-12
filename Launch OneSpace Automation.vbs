Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
electron = root & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(electron) Then
  MsgBox "Dependencies are missing. Open this folder in PowerShell and run npm install first.", 48, "OneSpace Automation"
  WScript.Quit 1
End If

shell.CurrentDirectory = root
shell.Run """" & electron & """ """ & root & """", 1, False
