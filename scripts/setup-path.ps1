$candidateDirectories = [System.Collections.Generic.List[string]]::new()
$commandNames = @("node", "npm", "git", "claude", "codex", "gemini", "grok", "three-aimigos")

function Add-ExistingDirectory {
  param([string]$Directory)

  if ([string]::IsNullOrWhiteSpace($Directory)) {
    return
  }

  if (Test-Path -LiteralPath $Directory -PathType Container) {
    $candidateDirectories.Add([System.IO.Path]::GetFullPath($Directory))
  }
}

function Add-CommandDirectory {
  param([string]$CommandName)

  $command = Get-Command -Name $CommandName -CommandType Application, ExternalScript -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($null -ne $command -and -not [string]::IsNullOrWhiteSpace($command.Path)) {
    Add-ExistingDirectory (Split-Path -Parent $command.Path)
  }
}

function Add-PathEntriesToSet {
  param(
    [AllowNull()][string]$PathValue,
    [System.Collections.Generic.HashSet[string]]$KnownDirectories
  )

  if ($null -eq $PathValue) {
    return
  }

  $separator = [System.IO.Path]::PathSeparator
  foreach ($entry in $PathValue -split [regex]::Escape($separator)) {
    $expanded = [Environment]::ExpandEnvironmentVariables($entry).Trim().TrimEnd([char]'\', [char]'/')
    if (-not [string]::IsNullOrWhiteSpace($expanded)) {
      [void]$KnownDirectories.Add($expanded)
    }
  }
}

function New-PathDirectorySet {
  param([string[]]$PathValues)

  $knownDirectories = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($pathValue in $PathValues) {
    Add-PathEntriesToSet $pathValue $knownDirectories
  }
  return ,$knownDirectories
}

function Merge-PathValue {
  param(
    [AllowNull()][string]$CurrentPath,
    [System.Collections.Generic.HashSet[string]]$KnownDirectories
  )

  $separator = [System.IO.Path]::PathSeparator
  $entries = if ($null -eq $CurrentPath) { @() } else { $CurrentPath -split [regex]::Escape($separator) }
  $updatedEntries = [System.Collections.Generic.List[string]]::new()

  foreach ($entry in $entries) {
    $updatedEntries.Add($entry)
  }
  Add-PathEntriesToSet $CurrentPath $KnownDirectories

  foreach ($directory in $candidateDirectories) {
    $normalizedDirectory = $directory.TrimEnd([char]'\', [char]'/')
    if ($KnownDirectories.Add($normalizedDirectory)) {
      $updatedEntries.Add($directory)
      Write-Host "Added to PATH: $directory"
    }
  }

  return [string]::Join($separator, $updatedEntries)
}

foreach ($commandName in $commandNames) {
  Add-CommandDirectory $commandName
}

if (Get-Command -Name "npm" -CommandType Application, ExternalScript -ErrorAction SilentlyContinue) {
  $npmPrefix = & npm prefix -g 2>$null | Select-Object -First 1
  if (-not [string]::IsNullOrWhiteSpace($npmPrefix)) {
    Add-ExistingDirectory $npmPrefix
  }
}

Add-ExistingDirectory (Join-Path $env:USERPROFILE ".local\bin")
Add-ExistingDirectory (Join-Path $env:USERPROFILE ".grok\bin")

$processKnownDirectories = New-PathDirectorySet @($env:Path)
$env:Path = Merge-PathValue $env:Path $processKnownDirectories
$machinePath = [Environment]::GetEnvironmentVariable("Path", [EnvironmentVariableTarget]::Machine)
$userPath = [Environment]::GetEnvironmentVariable("Path", [EnvironmentVariableTarget]::User)
$userKnownDirectories = New-PathDirectorySet @($machinePath, $userPath)
[Environment]::SetEnvironmentVariable("Path", (Merge-PathValue $userPath $userKnownDirectories), [EnvironmentVariableTarget]::User)

if ($MyInvocation.InvocationName -eq ".") {
  Write-Host "Updated this PowerShell session and the persistent user PATH."
} else {
  Write-Host "Persistent user PATH updated. Open a new PowerShell session or dot-source . .\scripts\setup-path.ps1 for this session."
}
