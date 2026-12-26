# Regenerate the niche / sub-niche pick lists baked into zum_prd_form.html.
#
# Sub niche is a metaobject reference on the product, so the form has to send a real
# metaobject GID - a free-typed name cannot be written. The list is therefore read
# from the live store and inlined into the form. Re-run this whenever sub niches or
# niches are added on zumbamboo.
#
#   powershell -NoProfile -File .\gen-zum-form-data.ps1
#
# Credentials come from %USERPROFILE%\.shopify (see admin/CLAUDE.md). Nothing is printed.

$ErrorActionPreference = 'Stop'

$formPath   = Join-Path $PSScriptRoot 'zum_prd_form.html'
$shop       = '422aa5-ca.myshopify.com'
$apiVersion = '2025-10'

$clientId     = (Get-Content "$env:USERPROFILE\.shopify\zumbamboo.client_id.txt" -Raw).Trim()
$ss           = Get-Content "$env:USERPROFILE\.shopify\zumbamboo.client_secret.enc" | ConvertTo-SecureString
$clientSecret = [System.Net.NetworkCredential]::new('', $ss).Password

$tok = Invoke-RestMethod -Method Post -Uri "https://$shop/admin/oauth/access_token" -Body @{
    grant_type = 'client_credentials'; client_id = $clientId; client_secret = $clientSecret
} -ContentType 'application/x-www-form-urlencoded' -TimeoutSec 30

$headers = @{ 'X-Shopify-Access-Token' = $tok.access_token }
$gqlUri  = "https://$shop/admin/api/$apiVersion/graphql.json"

function Invoke-GQL($query, $variables) {
    $payload = @{ query = $query }
    if ($variables) { $payload['variables'] = $variables }
    $resp = Invoke-RestMethod -Method Post -Uri $gqlUri -Headers $headers -ContentType 'application/json' `
        -Body ($payload | ConvertTo-Json -Depth 20 -Compress) -TimeoutSec 90
    # Shopify answers HTTP 200 with an errors list (bad query, missing scope, throttled): never go on with half a list
    if ($resp.errors) { throw "Shopify GraphQL errors: $($resp.errors | ConvertTo-Json -Depth 6 -Compress)" }
    if (-not $resp.data) { throw 'Shopify GraphQL answer has no data' }
    $resp
}

# A name as a JavaScript string literal that is safe inside the inline <script> of the form
function ConvertTo-JsLiteral([string]$s) {
    $s = $s.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n')
    $s = $s.Replace('</', '<\/').Replace('<!--', '<\!--')
    $s = $s.Replace([string][char]0x2028, '\u2028').Replace([string][char]0x2029, '\u2029')
    '"' + $s + '"'
}

# smoke test - make sure we are talking to the right store before writing anything
$shopName = (Invoke-GQL 'query{ shop{ name } }' $null).data.shop.name
if (-not $shopName) { throw 'smoke test failed: the store returned no shop name' }
Write-Host "store: $shopName"

# --- sub niches: metaobject type sub_niche -> [name, numeric id] ---
$subs = @(); $cursor = $null
do {
    $q = 'query($c:String){ metaobjects(type:"sub_niche", first:250, after:$c){ pageInfo{ hasNextPage endCursor } nodes{ id displayName } } }'
    $r = Invoke-GQL $q @{ c = $cursor }
    $subs   += $r.data.metaobjects.nodes
    $cursor  = $r.data.metaobjects.pageInfo.endCursor
} while ($r.data.metaobjects.pageInfo.hasNextPage)

$subRows = @($subs |
    Where-Object { $_.displayName } |
    Sort-Object displayName |
    ForEach-Object {
        $id = $_.id -replace '^gid://shopify/Metaobject/', ''
        if ($id -notmatch '^\d+$') { throw "unexpected metaobject id: $($_.id)" }
        '[' + (ConvertTo-JsLiteral $_.displayName) + ',"' + $id + '"]'
    })

# --- niches: distinct values of the niche field across swatch metaobjects ---
$niches = @{}; $cursor = $null
do {
    $q = 'query($c:String){ metaobjects(type:"swatch", first:250, after:$c){ pageInfo{ hasNextPage endCursor } nodes{ field(key:"niche"){ value } } } }'
    $r = Invoke-GQL $q @{ c = $cursor }
    foreach ($n in $r.data.metaobjects.nodes) {
        if ($n.field.value) {
            try { (ConvertFrom-Json $n.field.value) | ForEach-Object { if ($_) { $niches[$_] = 1 } } } catch {}
        }
    }
    $cursor = $r.data.metaobjects.pageInfo.endCursor
} while ($r.data.metaobjects.pageInfo.hasNextPage)

# Metafield custom.niche has an ASCII-apostrophe choice list, but some swatch metaobjects
# store curly apostrophes (Valentine's / St. Patrick's). Normalize so the submitted value
# matches a choice, otherwise productCreate rejects it.
$nicheRows = @($niches.Keys | Sort-Object | ForEach-Object {
    $v = $_ -replace [char]0x2019, "'" -replace [char]0x2018, "'"
    ConvertTo-JsLiteral $v
} | Select-Object -Unique)   # the same niche can be stored with both kinds of apostrophe

Write-Host "niches: $($nicheRows.Count)  sub niches: $($subRows.Count)"
if ($nicheRows.Count -eq 0 -or $subRows.Count -eq 0) { throw 'empty niche or sub niche list: the form is left as it is' }

$html = Get-Content $formPath -Raw -Encoding UTF8
$nichePat = '(/\*__NICHE_DATA__\*/)\[[^\r\n]*\];'
$subPat   = '(/\*__SUBNICHE_DATA__\*/)\[[^\r\n]*\];'
foreach ($pat in @($nichePat, $subPat)) {
    $found = [regex]::Matches($html, $pat).Count
    if ($found -ne 1) { throw "marker matched $found times (expected 1) in ${formPath}: $pat" }
}
# a $ in a name would be read as a group reference by Regex.Replace: doubled, it is a plain $
$html = [regex]::Replace($html, $nichePat, '${1}[' + ($nicheRows -join ',').Replace('$', '$$') + '];')
$html = [regex]::Replace($html, $subPat,   '${1}[' + ($subRows   -join ',').Replace('$', '$$') + '];')

# UTF-8 without BOM - the page declares <meta charset="UTF-8">
[System.IO.File]::WriteAllText($formPath, $html, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "written: $formPath"
