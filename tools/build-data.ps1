# Builds js/data.js from the open data published by the ARK Smart Breeding project
# (https://github.com/cadon/ARKStatsExtractor). Run it again after a game patch to refresh.
#
#   powershell -ExecutionPolicy Bypass -File tools\build-data.ps1
#
# Add -Offline to rebuild from the files already in data-src\ without downloading.

param([switch]$Offline)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'data-src'
$out  = Join-Path $root 'js\data.js'
New-Item -ItemType Directory -Force $src | Out-Null

$base = 'https://raw.githubusercontent.com/cadon/ARKStatsExtractor/master/ARKBreedingStats/json'
$files = @{
    'values.json'         = "$base/values/values.json"
    'ASA-values.json'     = "$base/values/ASA-values.json"
    'tamingFoodData.json' = "$base/tamingFoodData.json"
}
if (-not $Offline) {
    foreach ($f in $files.Keys) {
        Write-Host "Downloading $f ..."
        Invoke-WebRequest -UseBasicParsing $files[$f] -OutFile (Join-Path $src $f)
    }
}

function Read-JsonFile($name) { Get-Content -Raw -Encoding UTF8 (Join-Path $src $name) | ConvertFrom-Json }
$ase  = Read-JsonFile 'values.json'
$asa  = Read-JsonFile 'ASA-values.json'
$food = (Read-JsonFile 'tamingFoodData.json').tamingFoodData
$defaultFoods = $food.default.specialFoodValues

# Overlay ASA entries on top of the ASE entries with the same blueprint (field by field).
$asaByBp = @{}
foreach ($s in $ase.species) { $asaByBp[$s.blueprintPath] = $s }
$merged = @{}
foreach ($s in $asa.species) {
    if ($asaByBp.ContainsKey($s.blueprintPath)) {
        $copy = $asaByBp[$s.blueprintPath].PSObject.Copy()
        foreach ($p in $s.PSObject.Properties) {
            if ($null -ne $p.Value) { $copy | Add-Member -Force -NotePropertyName $p.Name -NotePropertyValue $p.Value }
        }
        $merged[$s.blueprintPath] = $copy
    } else {
        $merged[$s.blueprintPath] = $s
    }
}
$asaList = foreach ($s in $ase.species) { if ($merged.ContainsKey($s.blueprintPath)) { $merged[$s.blueprintPath]; $merged.Remove($s.blueprintPath) } else { $s } }
$asaList = @($asaList) + @($merged.Values)

function Get-Foods($name) {
    $entry = $food.$name
    if ($null -eq $entry -or $null -eq $entry.eats) { return $null }
    # ArrayList so a creature with just one food still gets a list of lists (PowerShell flattens otherwise)
    $list = New-Object System.Collections.ArrayList
    foreach ($fname in $entry.eats) {
        $v = $null
        if ($entry.specialFoodValues) { $v = $entry.specialFoodValues.$fname }
        if ($null -eq $v) { $v = $defaultFoods.$fname }
        if ($null -ne $v -and $v.f -gt 0 -and $v.a -gt 0) { [void]$list.Add(@($fname, [math]::Round($v.f, 3), [math]::Round($v.a, 3))) }
    }
    return , $list
}

$mapTags = @('Genesis','Genesis2','LostColony','Astraeos','Extinction','Aberration','ScorchedEarth','Fjordur',
             'Ragnarok','Valguero','LostIsland','TheCenter','CrystalIsles','Frontier','Male')

function Convert-Species($list) {
    $seen = @{}
    $result = New-Object System.Collections.ArrayList
    foreach ($s in $list) {
        # 'variants' mixes map names (keep) with special versions like Aberrant/Mission/Boss/Tek (skip).
        if (@($s.variants | Where-Object { $_ -and $mapTags -notcontains $_ }).Count -gt 0) { continue }
        if (-not $s.taming -and -not $s.breeding) { continue }
        if ($seen.ContainsKey($s.name)) { continue }
        $seen[$s.name] = $true

        $raw = $s.fullStatsRaw
        $skip = 0; if ($s.skipWildLevelStats) { $skip = [int]$s.skipWildLevelStats }
        $stats = @()
        for ($i = 0; $i -lt 12; $i++) {
            if ($i -eq 2) { continue }                                   # torpor isn't bred for
            if ($raw -and $raw.Count -gt $i -and $null -ne $raw[$i] -and $raw[$i][1] -gt 0 -and -not ($skip -band (1 -shl $i))) { $stats += $i }
        }
        $o = [ordered]@{ n = $s.name; st = $stats }
        if ($s.isFlyer)  { $o.fly = 1 }
        if ($s.noGender) { $o.ng = 1 }
        if ($raw -and $raw.Count -gt 2 -and $raw[2]) { $o.tp = @($raw[2][0], $raw[2][1]) }
        $t = $s.taming
        if ($t -and ($t.violent -or $t.nonViolent) -and $t.affinityNeeded0) {
            $o.t = [ordered]@{
                nv = [int][bool]$t.nonViolent; ie = $t.tamingIneffectiveness
                a0 = $t.affinityNeeded0; apl = $t.affinityIncreasePL
                td = $t.torporDepletionPS0; fb = $t.foodConsumptionBase; fm = $t.foodConsumptionMult
                wa = $t.wakeAffinityMult; wf = $t.wakeFoodDeplMult
            }
            $o.f = Get-Foods $s.name
            # Extra torpor for hitting certain body parts, e.g. headshots. Stored as [label, multiplier].
            if ($s.boneDamageAdjusters) {
                $spots = New-Object System.Collections.ArrayList
                $seenSpot = @{}
                foreach ($p in $s.boneDamageAdjusters.PSObject.Properties) {
                    $label = switch -Regex ($p.Name) {
                        'head|skl|eye'                 { 'Head'; break }
                        'neck'                         { 'Neck'; break }
                        'jaw|muzzle|snout|beak|tooth'  { 'Jaw'; break }
                        'tail|stinger'                 { 'Tail'; break }
                        default                        { 'Other body part' }
                    }
                    $key = "$label|$($p.Value)"
                    if ($p.Value -gt 0 -and $p.Value -ne 1 -and -not $seenSpot.ContainsKey($key)) { $seenSpot[$key] = 1; [void]$spots.Add(@($label, $p.Value)) }
                }
                if ($spots.Count) { $o.bd = $spots }
            }
        }
        $b = $s.breeding
        if ($b -and $b.maturationTime -gt 0) {
            $o.b = [ordered]@{ g = $b.gestationTime; i = $b.incubationTime; m = $b.maturationTime
                               c0 = $b.matingCooldownMin; c1 = $b.matingCooldownMax; e0 = $b.eggTempMin; e1 = $b.eggTempMax }
        }
        [void]$result.Add($o)
    }
    return , @($result | Sort-Object { $_.n })
}

Write-Host 'Converting...'
$aseOut = Convert-Species $ase.species
$asaOut = Convert-Species $asaList
$json = ConvertTo-Json -InputObject ([ordered]@{ ase = $aseOut; asa = $asaOut }) -Depth 8 -Compress
$header = "// GENERATED by tools/build-data.ps1 on $(Get-Date -Format yyyy-MM-dd). Do not edit by hand.`n// Source: ARK Smart Breeding open data (github.com/cadon/ARKStatsExtractor). ASE $($ase.version), ASA $($asa.version).`n"
[IO.File]::WriteAllText($out, $header + "window.ARK_DATA = $json;`n", (New-Object Text.UTF8Encoding $false))
Write-Host "Wrote $out  (ASE: $($aseOut.Count) creatures, ASA: $($asaOut.Count) creatures)"
