' Sobe o servidor sem abrir janela. Se ele já estiver no ar, o novo processo sai na hora.
' Procura o Node 22.5+ instalado pelo nvm (sem mexer na versão global); se não achar, usa o "node" do PATH.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
raiz = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

node = ""
melhor = 0
nvm = sh.ExpandEnvironmentStrings("%NVM_HOME%")
If nvm <> "%NVM_HOME%" Then
  If fso.FolderExists(nvm) Then
    For Each f In fso.GetFolder(nvm).SubFolders
      partes = Split(Mid(f.Name, 2), ".")
      If LCase(Left(f.Name, 1)) = "v" And UBound(partes) >= 1 Then
        If IsNumeric(partes(0)) And IsNumeric(partes(1)) Then
          v = CLng(partes(0)) * 1000 + CLng(partes(1))
          If v >= 22005 And v > melhor And fso.FileExists(f.Path & "\node.exe") Then
            melhor = v
            node = f.Path & "\node.exe"
          End If
        End If
      End If
    Next
  End If
End If
If node = "" Then node = "node"

sh.CurrentDirectory = raiz
sh.Run """" & node & """ --disable-warning=ExperimentalWarning """ & raiz & "\servidor\servidor.js""", 0, False
