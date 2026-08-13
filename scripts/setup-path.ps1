$candidateDirectories = [System.Collections.Generic.List[string]]::new()
$commandNames = @("node", "npm", "git", "claude", "codex", "gemini", "three-aimigos")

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

function Merge-PathValue {
  param([AllowNull()][string]$CurrentPath)

  $separator = [System.IO.Path]::PathSeparator
  $entries = if ($null -eq $CurrentPath) { @() } else { $CurrentPath -split [regex]::Escape($separator) }
  $updatedEntries = [System.Collections.Generic.List[string]]::new()
  $knownDirectories = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

  foreach ($entry in $entries) {
    $updatedEntries.Add($entry)
    $expanded = [Environment]::ExpandEnvironmentVariables($entry).Trim().TrimEnd([char]'\', [char]'/')
    if (-not [string]::IsNullOrWhiteSpace($expanded)) {
      $knownDirectories.Add($expanded)
    }
  }

  foreach ($directory in $candidateDirectories) {
    $normalizedDirectory = $directory.TrimEnd([char]'\', [char]'/')
    if ($knownDirectories.Add($normalizedDirectory)) {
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

$env:Path = Merge-PathValue $env:Path
$userPath = [Environment]::GetEnvironmentVariable("Path", [EnvironmentVariableTarget]::User)
[Environment]::SetEnvironmentVariable("Path", (Merge-PathValue $userPath), [EnvironmentVariableTarget]::User)
