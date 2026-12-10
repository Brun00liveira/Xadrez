' Roda o worker sem abrir janela preta (usado pelo Agendador de Tarefas).
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = pasta
sh.Run "node """ & pasta & "\worker\analisar.js""", 0, False
