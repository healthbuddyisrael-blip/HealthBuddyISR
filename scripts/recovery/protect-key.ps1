param([ValidateSet('protect','unprotect')][string]$Action)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
# Private stdin/stdout pipes only. Never invoke unprotect in a visible terminal.
$inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
if ($Action -eq 'protect') {
  $outputBytes=[System.Security.Cryptography.ProtectedData]::Protect($inputBytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
} else {
  $outputBytes=[System.Security.Cryptography.ProtectedData]::Unprotect($inputBytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
}
[Console]::Write([Convert]::ToBase64String($outputBytes))
