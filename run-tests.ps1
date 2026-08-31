# run-tests.ps1 - every check in the project, from any working directory.
#
#   .\run-tests.ps1              all suites
#   .\run-tests.ps1 -Python      Python only
#   .\run-tests.ps1 -Node        Node only
#
# Exists because running these by hand keeps going wrong in ways that have
# nothing to do with the code: `cd D:\...` from a C: prompt does not change
# drive without /d, and the `py` launcher picks the newest Python on the machine
# rather than the 3.11 this project's venv is built on. Both cost a debugging
# round trip. Every path below is derived from $PSScriptRoot, so the working
# directory cannot matter, and the interpreter is the venv's unless it is absent.
#
# Two tools are deliberately not here, for the same reason: every suite below
# stubs the network, and both of these exist to ask the real thing a question.
#
#   sign_translator> python tools\probe_sources.py --sample 25 --fetch
#       does multi-source acquisition actually download
#
#   api-server> node tools\groq-models.mjs
#       which models this key really has, and which one would gloss a sentence.
#       Worth running after any Groq complaint: if it prints PROBLEM, none of the
#       wanted models exist on the account and every sentence is being rewritten
#       by whatever sorted first, which is how an agentic endpoint ended up doing
#       the translating.
#
# And one suite, for the same reason again:
#
#   api-server> $env:SIGNAI_LIVE_GLOSS=1; node glossLive.test.mjs
#       the only check that can judge a *translation* rather than the plumbing
#       around one. Everything below stubs Groq, so nothing below can tell you
#       whether "How to go to the mosque?" comes back as MOSQUE GO HOW or as the
#       PRAY TO GO HOW that was reported. Run it after any prompt edit. A failure
#       there is a prompt problem, and a rate limit there is not a defect.

param(
    [switch]$Python,
    [switch]$Node
)

$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not ($Python -or $Node)) { $Python = $true; $Node = $true }

$pySuites = @(
    'test_extract_window.py',
    'test_animator_extract.py',
    'test_request_scope.py',
    'test_word_cache.py',
    'test_clip_choice.py',
    'test_retime.py',
    'test_acquire.py',
    'test_warm_start.py',
    'test_vocab_tiers.py',
    'test_extract_log.py'
)

$nodeSuites = @(
    'cacheKeys.test.mjs',
    'planCache.test.mjs',
    'clearCache.test.mjs',
    'glossPlan.test.mjs',
    'gloss.test.mjs',
    'glossParse.test.mjs',
    'variants.test.mjs',
    'localGuard.test.mjs',
    'acquireWord.test.mjs',
    'progress.test.mjs',
    'tools\bench-translate.test.mjs',
    'serverGloss.test.mjs'
)

$results = @()

function Add-Result($name, $ok, $note) {
    $script:results += [pscustomobject]@{ Suite = $name; Ok = $ok; Note = $note }
}

function Resolve-Python {
    <#
      The first interpreter that actually starts. `py -3.11` is not enough on its
      own: a corrupt install still resolves as a path, and launching it fails with
      "%1 is not a valid Win32 application" only at process-creation time. So each
      candidate is proved by running it.
    #>
    $candidates = @(
        (Join-Path $root 'sign_translator\venv\Scripts\python.exe'),
        (Join-Path $root 'backend\venv\Scripts\python.exe')
    )
    foreach ($c in (Get-Command python, python3 -All -ErrorAction SilentlyContinue)) {
        if ($c.Source) { $candidates += $c.Source }
    }

    foreach ($exe in $candidates) {
        if (-not (Test-Path $exe)) { continue }
        $probe = & $exe -c "import sys; print(sys.version.split()[0])" 2>&1
        if ($LASTEXITCODE -eq 0 -and $probe -match '^\d+\.\d+') {
            return [pscustomobject]@{ Exe = $exe; Version = "$probe".Trim() }
        }
    }
    return $null
}

if ($Python) {
    Write-Host ''
    $interp = Resolve-Python
    if (-not $interp) {
        Write-Host 'No working Python found.' -ForegroundColor Red
        Write-Host 'Expected the project venv at sign_translator\venv\Scripts\python.exe'
        foreach ($s in $pySuites) { Add-Result $s $false 'no interpreter' }
    }
    else {
        Write-Host "Python $($interp.Version)  $($interp.Exe)" -ForegroundColor DarkGray
        Push-Location (Join-Path $root 'sign_translator')
        foreach ($suite in $pySuites) {
            $path = Join-Path 'tools' $suite
            if (-not (Test-Path $path)) { Add-Result $suite $false 'missing'; continue }
            Write-Host ''
            Write-Host "--- $suite" -ForegroundColor Cyan
            & $interp.Exe $path
            Add-Result $suite ($LASTEXITCODE -eq 0) "exit $LASTEXITCODE"
        }
        Pop-Location
    }
}

if ($Node) {
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue)
    if (-not $nodeExe) {
        Write-Host 'node is not on PATH.' -ForegroundColor Red
        foreach ($s in $nodeSuites) { Add-Result $s $false 'no node' }
    }
    else {
        Push-Location (Join-Path $root 'api-server')
        foreach ($suite in $nodeSuites) {
            if (-not (Test-Path $suite)) { Add-Result $suite $false 'missing'; continue }
            Write-Host ''
            Write-Host "--- $suite" -ForegroundColor Cyan
            & node $suite
            Add-Result $suite ($LASTEXITCODE -eq 0) "exit $LASTEXITCODE"
        }
        Pop-Location
    }
}

Write-Host ''
Write-Host '======== summary ========'
foreach ($r in $results) {
    if ($r.Ok) { Write-Host ("  ok    " + $r.Suite) -ForegroundColor Green }
    else { Write-Host ("  FAIL  " + $r.Suite + "  (" + $r.Note + ")") -ForegroundColor Red }
}
$bad = @($results | Where-Object { -not $_.Ok })
Write-Host ''
if ($bad.Count -gt 0) {
    Write-Host "$($bad.Count) of $($results.Count) suites failed" -ForegroundColor Red
    exit 1
}
Write-Host "all $($results.Count) suites passed" -ForegroundColor Green
