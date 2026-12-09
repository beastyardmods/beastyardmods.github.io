param([switch]$Cloudflare)

$ErrorActionPreference = 'Stop'
$composeFiles = @('-f', (Join-Path $PSScriptRoot 'compose.yaml'))
if ($Cloudflare) { $composeFiles += @('-f', (Join-Path $PSScriptRoot 'compose.cloudflare.yaml')) }
$settingsFile = Join-Path $PSScriptRoot 'public.env'
$funnelTarget = 'tcp://127.0.0.1:3080'
$funnelMode = @('--proxy-protocol=2', '--tls-terminated-tcp=443')

function Connect-Docker {
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) {
        throw 'Install Docker Desktop, open it, then reopen this launcher.'
    }
    $env:DOCKER_CONTEXT = $null
    foreach ($pipe in @('npipe:////./pipe/dockerDesktopLinuxEngine', 'npipe:////./pipe/docker_engine')) {
        $env:DOCKER_HOST = $pipe
        try {
            $engine = & docker.exe info --format '{{.OSType}}' 2>$null
            if ($LASTEXITCODE -eq 0 -and ([string]$engine).Trim() -eq 'linux') { return }
        } catch { continue }
    }
    throw 'Docker Desktop did not respond on a local Linux engine. Check the Docker tray menu for Switch to Linux containers.'
}

function Invoke-Compose([string[]]$commandArguments) {
    & docker.exe compose --project-name beastyard-public --env-file $settingsFile @composeFiles @commandArguments
    if ($LASTEXITCODE -ne 0) { throw 'Docker could not finish the requested operation. See the output above.' }
}

function Get-Tailscale {
    $command = Get-Command tailscale.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $installed = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (Test-Path -LiteralPath $installed) { return $installed }
    throw 'Install and sign in to Tailscale on this PC, then reopen the launcher.'
}

function Get-PublicHostname($tailscale) {
    $status = & $tailscale status --json
    if ($LASTEXITCODE -ne 0) { throw 'Open Tailscale and check that it is connected.' }
    $node = $status | ConvertFrom-Json
    $hostname = ([string]$node.Self.DNSName).TrimEnd('.').ToLowerInvariant()
    if ($node.BackendState -ne 'Running' -or $hostname -notmatch '^[a-z0-9][a-z0-9.-]+\.ts\.net$') {
        throw 'Connect Tailscale and enable MagicDNS in your Tailscale admin console.'
    }
    return $hostname
}

function New-Secret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function Read-CloudflareSettings {
    $hostname = (Read-Host 'Address the site will use, such as mods.example.com').Trim().ToLowerInvariant()
    if ([Uri]::CheckHostName($hostname) -ne [UriHostNameType]::Dns -or !$hostname.Contains('.')) {
        throw 'Enter just the hostname, without https:// or a path.'
    }
    $secure = Read-Host 'Tunnel token from the Cloudflare dashboard' -AsSecureString
    $pasted = [Net.NetworkCredential]::new('', $secure).Password
    if ($pasted -notmatch '(eyJ[A-Za-z0-9_=-]{40,})') {
        throw 'That does not look like a tunnel token. It is the long value starting with eyJ.'
    }
    return @{ Hostname = $hostname; Extra = @("TUNNEL_TOKEN=$($Matches[1])") }
}

function Set-EmailSettings($hostname, [string[]]$extra = @()) {
    Write-Host 'Enter the SMTP details from your email provider. The password is entered here on this PC.'
    $mailHost = (Read-Host 'SMTP server hostname').Trim().ToLowerInvariant()
    if ([Uri]::CheckHostName($mailHost) -ne [UriHostNameType]::Dns -or !$mailHost.Contains('.')) {
        throw 'Enter the SMTP hostname, such as smtp.example.com, without a URL or port.'
    }
    $port = (Read-Host 'SMTP port (465 for TLS, 587 for STARTTLS)').Trim()
    if ($port -notin @('465', '587')) { throw 'Choose the port listed by your provider for TLS or STARTTLS.' }
    $login = (Read-Host 'SMTP username').Trim()
    $sender = (Read-Host 'Verified From email address').Trim()
    if (!$login -or $sender -notmatch '^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') {
        throw 'Enter your SMTP username and the verified From email address from your provider.'
    }
    $password = Read-Host 'SMTP app password or SMTP key' -AsSecureString
    if (!$password.Length) { throw 'The SMTP credential is required.' }
    $credential = [Net.NetworkCredential]::new($login, $password)
    $protocol = if ($port -eq '465') { 'smtps' } else { 'smtp' }
    $mailUrl = '{0}://{1}:{2}@{3}:{4}' -f $protocol, [Uri]::EscapeDataString($credential.UserName), [Uri]::EscapeDataString($credential.Password), $mailHost, $port

    if (Test-Path -LiteralPath $settingsFile) {
        $settings = @(Get-Content -LiteralPath $settingsFile | Where-Object { $_ -notmatch '^(SMTP_URL|SMTP_FROM|BEASTYARD_HOST|TUNNEL_TOKEN)=' })
    } else {
        $settings = @('BETTER_AUTH_SECRET', 'POSTGRES_PASSWORD', 'MIGRATION_PASSWORD', 'WEB_PASSWORD', 'WORKER_PASSWORD', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY') | ForEach-Object { "$_=$(New-Secret)" }
    }
    $settings += @("BEASTYARD_HOST=$hostname", "SMTP_URL=$mailUrl", "SMTP_FROM=$sender") + $extra
    [IO.File]::WriteAllLines($settingsFile, [string[]]$settings, [Text.Encoding]::ASCII)
    Write-Host 'Public settings saved. Choose Start or update to apply them.'
}

function Get-SavedHostname {
    if (!(Test-Path -LiteralPath $settingsFile)) { throw 'Choose option 1 first.' }
    $lines = Get-Content -LiteralPath $settingsFile
    if ($Cloudflare -and !($lines -match '^TUNNEL_TOKEN=')) { throw 'Choose option 1 first.' }
    $entry = $lines | Where-Object { $_.StartsWith('BEASTYARD_HOST=') } | Select-Object -First 1
    $pattern = if ($Cloudflare) { '^BEASTYARD_HOST=([a-z0-9][a-z0-9.-]+\.[a-z0-9-]{2,})$' } else { '^BEASTYARD_HOST=([a-z0-9][a-z0-9.-]+\.ts\.net)$' }
    if ($entry -notmatch $pattern) { throw 'Run option 1 again.' }
    return $Matches[1]
}

function Set-PagesFrontend {
    Get-SavedHostname | Out-Null
    $frontend = (Read-Host 'GitHub Pages site origin, or press Enter to disable').Trim().TrimEnd('/').ToLowerInvariant()
    if ($frontend -and $frontend -notmatch '^https://[a-z0-9][a-z0-9-]*\.github\.io$') {
        throw 'Enter a GitHub Pages address like https://example-owner.github.io.'
    }
    $settings = @(Get-Content -LiteralPath $settingsFile | Where-Object { $_ -notmatch '^BEASTYARD_PAGES_ORIGIN=' })
    $settings += "BEASTYARD_PAGES_ORIGIN=$frontend"
    [IO.File]::WriteAllLines($settingsFile, [string[]]$settings, [Text.Encoding]::ASCII)
    Write-Host 'Frontend settings saved. Choose Start or update to apply them.'
}

function Set-BetaPassword {
    Get-SavedHostname | Out-Null
    $password = (Read-Host 'Password to give your testers, or press Enter to remove it').Trim()
    if ($password -and ($password -notmatch '^[!-~]{10,64}$' -or $password -match "['\\]")) {
        throw 'Use 10 to 64 characters, with no spaces, apostrophes, backslashes or accented letters.'
    }
    $settings = @(Get-Content -LiteralPath $settingsFile | Where-Object { $_ -notmatch '^(BETA_LOGIN|BETA_PASSWORD)=' })
    # The single quotes stop Docker treating a $ in the password as a variable.
    if ($password) { $settings += "BETA_PASSWORD='$password'" }
    [IO.File]::WriteAllLines($settingsFile, [string[]]$settings, [Text.Encoding]::ASCII)
    if ($password) {
        Write-Host 'Saved. Choose Start or update to apply it.'
    } else {
        Write-Host 'Password removed. Choose Start or update to open the site to everyone.'
    }
}

function Get-FunnelConfig($tailscale) {
    $status = & $tailscale funnel status --json
    if ($LASTEXITCODE -ne 0) { throw 'Tailscale could not read its public link settings.' }
    return ($status | ConvertFrom-Json)
}

function Test-OurFunnel($config, $hostname) {
    $route = $config.TCP.'443'
    return ($route.TCPForward -eq '127.0.0.1:3080' -and $route.TerminateTLS -eq $hostname -and $route.ProxyProtocol -eq 2 -and $config.AllowFunnel."${hostname}:443" -eq $true)
}

function Test-Stack($hostname) {
    & curl.exe --silent --show-error --fail --max-time 10 --header "Host: $hostname" http://127.0.0.1:3080/api/health | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The public stack is still starting or unavailable. Choose Start or update and check Docker Desktop.' }
    Invoke-Compose ('exec', '-T', 'worker', 'npm', 'run', 'operator', '--', 'health')
    Invoke-Compose ('exec', '-T', 'web', 'npm', 'run', 'operator', '--', 'check-mail')
}

function Publish-Tunnel {
    $hostname = Get-SavedHostname
    Connect-Docker
    Test-Stack $hostname
    Invoke-Compose ('--profile', 'live', 'up', '-d', '--no-build', 'tunnel')
    Write-Host 'Waiting for the public address to answer...'
    foreach ($attempt in 1..12) {
        Start-Sleep -Seconds 5
        & curl.exe --silent --fail --max-time 10 "https://$hostname/api/health" | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "Public address: https://$hostname"
            Start-Process "https://$hostname"
            return
        }
    }
    throw "https://$hostname did not answer. In the Cloudflare dashboard, check that the tunnel's route for it points to http://proxy:80."
}

function Stop-Tunnel {
    Get-SavedHostname | Out-Null
    Connect-Docker
    Invoke-Compose ('--profile', 'live', 'stop', 'tunnel')
    Write-Host 'Site taken offline. Docker data is still on this PC.'
}

function Publish-Site {
    $tailscale = Get-Tailscale
    $hostname = Get-PublicHostname $tailscale
    if ($hostname -ne (Get-SavedHostname)) { throw 'The Tailscale address changed. Run setup again, then start the stack with the new address.' }
    $config = Get-FunnelConfig $tailscale
    $alreadyPublished = Test-OurFunnel $config $hostname
    if (!$alreadyPublished -and ($config.TCP.'443' -or @($config.Foreground.PSObject.Properties | Where-Object { $_.Value.TCP.'443' }).Count)) {
        throw 'Tailscale is already using port 443 for another share. Remove that share in Tailscale before publishing BEASTYARD.'
    }
    Connect-Docker
    Test-Stack $hostname
    if (!$alreadyPublished) {
        & $tailscale funnel --bg @funnelMode $funnelTarget
        if ($LASTEXITCODE -ne 0 -or !(Test-OurFunnel (Get-FunnelConfig $tailscale) $hostname)) {
            throw 'Tailscale has not enabled the public link. Follow its browser prompt and choose Publish again.'
        }
    }
    Write-Host "Public address: https://$hostname"
    Start-Process "https://$hostname"
}

function Stop-PublicLink {
    $tailscale = Get-Tailscale
    $hostname = Get-SavedHostname
    if (!(Test-OurFunnel (Get-FunnelConfig $tailscale) $hostname)) { throw 'No matching BEASTYARD Funnel was found on this PC.' }
    & $tailscale funnel @funnelMode $funnelTarget off
    if ($LASTEXITCODE -ne 0) { throw 'Tailscale could not turn off the public link.' }
    Write-Host 'Public link turned off. Docker data is still on this PC.'
}

while ($true) {
    if ($Cloudflare) {
        Write-Host "`nBEASTYARD public hosting (Cloudflare)"
        Write-Host '1. Set up email, domain and tunnel'
    } else {
        Write-Host "`nBEASTYARD public hosting"
        Write-Host '1. Set up email and public address'
    }
    Write-Host '2. Start or update the public stack'
    Write-Host '3. Publish and open the public link'
    Write-Host '4. Make a verified profile an admin'
    Write-Host '5. Turn off the public link'
    Write-Host '6. Set up the GitHub Pages frontend'
    Write-Host '7. Set or remove the closed beta password'
    Write-Host 'X. Close'
    try {
        switch (Read-Host 'Choose an option') {
            '1' {
                if ($Cloudflare) {
                    $site = Read-CloudflareSettings
                    Set-EmailSettings $site.Hostname $site.Extra
                } else {
                    Set-EmailSettings (Get-PublicHostname (Get-Tailscale))
                }
            }
            '2' {
                Get-SavedHostname | Out-Null
                $saved = Get-Content -LiteralPath $settingsFile
                # Starting with only the old setting would leave the site open.
                if (($saved -match '^BETA_LOGIN=.') -and !($saved -match '^BETA_PASSWORD=')) {
                    throw 'The beta password is saved the old way. Choose option 7 to set it again, then start.'
                }
                Connect-Docker
                Invoke-Compose ('build', 'web', 'scanner')
                Invoke-Compose ('up', '-d', '--no-build', '--remove-orphans')
                Write-Host 'Stack started. Choose Publish once the scanner has downloaded its signatures.'
            }
            '3' { if ($Cloudflare) { Publish-Tunnel } else { Publish-Site } }
            '4' {
                Get-SavedHostname | Out-Null
                $handle = (Read-Host 'Enter your verified public BEASTYARD profile handle').Trim().ToLowerInvariant()
                if ($handle -notmatch '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$') { throw 'Enter a valid BEASTYARD profile handle.' }
                Connect-Docker
                Invoke-Compose ('run', '--rm', '--no-deps', 'migrate', 'npm', 'run', 'operator', '--', 'grant-admin', $handle)
            }
            '5' { if ($Cloudflare) { Stop-Tunnel } else { Stop-PublicLink } }
            '6' { Set-PagesFrontend }
            '7' { Set-BetaPassword }
            'x' { exit 0 }
            default { Write-Host 'Choose a listed option.' }
        }
    } catch {
        Write-Host $_.Exception.Message -ForegroundColor Red
    }
}
