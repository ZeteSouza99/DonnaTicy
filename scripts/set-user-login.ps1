$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $rows = & node --import tsx scripts/set-user-login.ts --list
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel consultar as contas.' }
    $users = @($rows | ConvertFrom-Json)
    if ($users.Count -ne 1) { throw 'A conta administradora unica precisa estar configurada e ativa.' }
    $username = Read-Host 'Novo usuario do administrador'
    $secret = Read-Host 'Nova senha' -AsSecureString
    $confirmation = Read-Host 'Repita a nova senha' -AsSecureString
    $first = [System.Net.NetworkCredential]::new('', $secret).Password
    $second = [System.Net.NetworkCredential]::new('', $confirmation).Password
    if ($first -cne $second) { throw 'As senhas sao diferentes. Nada foi alterado.' }
    $payload = @{ userId = $users[0].id; username = $username; password = $first } | ConvertTo-Json -Compress
    $payload | & node --import tsx scripts/set-user-login.ts
    if ($LASTEXITCODE -ne 0) { throw 'O login nao foi alterado.' }
} finally {
    $payload = $null
    $first = $null
    $second = $null
    if ($secret) { $secret.Dispose() }
    if ($confirmation) { $confirmation.Dispose() }
    Pop-Location
}
