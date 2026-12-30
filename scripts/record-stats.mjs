// Appends a download count snapshot from the generated releases.json files to the stats data directory.
// Usage: node scripts/record-stats.mjs <site output dir> <stats data dir>
//
// Layout of the stats data directory:
//   index.json            the projects, so the stats page knows what to load, and the size of each data file
//   totals.csv            all projects combined, one row per run
//   <slug>/totals.csv     one row per run
//   <slug>/versions.csv   one row per downloadable file of a release (a Modrinth version, a CurseForge file or a
//                         GitHub release asset), only when its downloads or what it is built for changed since its
//                         last row. A file that is gone gets a last row with 0 downloads. Everything per version,
//                         platform, mod loader and Minecraft version is derived from this file by the stats page.
//                         To keep the file small, name, loaders and gameVersions are only written in the first row
//                         of a file and when they change: empty means the same as in the previous row of the file.
import fs from 'node:fs'
import path from 'node:path'
import {carryForward, formatCsvRow, parseCsv} from './csv.mjs'

const SOURCES = ['github', 'modrinth', 'curseforge']
const TOTALS_HEADER = ['timestamp', ...SOURCES, 'total']
// loaders and gameVersions are lists separated by ";", as the platforms give them
const VERSIONS_HEADER = ['timestamp', 'version', 'source', 'file', 'name', 'loaders', 'gameVersions', 'downloads']
const FILE_METADATA = ['name', 'loaders', 'gameVersions']

const [outputDir, dataDir] = process.argv.slice(2)
if (!outputDir || !dataDir) {
    console.error('Usage: node scripts/record-stats.mjs <site output dir> <stats data dir>')
    process.exit(1)
}

function readJson(url) {
    // the JSON files refer to each other by their public URL, which maps onto the output dir
    const file = path.join(outputDir, decodeURIComponent(new URL(url).pathname))
    return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function countsOf(stats) {
    const counts = Object.fromEntries(SOURCES.map(source => [source, '']))
    for (const entry of stats?.downloads ?? []) {
        if (SOURCES.includes(entry.source)) {
            counts[entry.source] = String(entry.downloads)
        }
    }
    counts.total = String(stats?.totalDownloads ?? '')
    return counts
}

function readCsv(file) {
    return fs.existsSync(file) ? parseCsv(fs.readFileSync(file, 'utf8')) : []
}

function appendCsv(file, columns, rows) {
    if (rows.length === 0) {
        return
    }
    fs.mkdirSync(path.dirname(file), {recursive: true})
    let text = fs.existsSync(file) ? '' : columns.join(',') + '\n'
    for (const row of rows) {
        text += formatCsvRow(columns, row)
    }
    fs.appendFileSync(file, text)
}

function lastTimestamp(file) {
    const rows = readCsv(file)
    return rows.length > 0 ? rows[rows.length - 1].timestamp : null
}

function list(values) {
    return (values ?? []).join(';')
}

// the downloadable files of a release, with what they are built for, as far as the platform says
function filesOf(release) {
    return release.sources.flatMap(source => {
        if (source.source === 'modrinth') {
            return [{
                source: 'modrinth',
                file: source.id,
                name: (source.files ?? []).find(file => file.primary)?.filename ?? source.files?.[0]?.filename ?? '',
                loaders: list(source.loaders),
                gameVersions: list(source.gameVersions),
                downloads: source.downloads
            }]
        }
        if (source.source === 'curseforge') {
            // CurseForge lists the mod loaders among the game versions
            return [{
                source: 'curseforge',
                file: source.id,
                name: source.fileName ?? '',
                loaders: '',
                gameVersions: list(source.gameVersions),
                downloads: source.totalDownloads
            }]
        }
        if (source.source === 'github') {
            return (source.assets ?? []).map(asset => ({
                source: 'github',
                file: asset.id,
                name: asset.name,
                loaders: '',
                gameVersions: '',
                downloads: asset.downloadCount
            }))
        }
        return []
    })
}

function slugOf(projectUrl) {
    return path.basename(path.dirname(new URL(projectUrl).pathname))
}

const root = JSON.parse(fs.readFileSync(path.join(outputDir, 'releases.json'), 'utf8'))
// minute precision is plenty and keeps the files small
const timestamp = root.indexedAt.replace(/:\d\d(\.\d+)?Z$/, 'Z')

const rootTotalsFile = path.join(dataDir, 'totals.csv')
if (lastTimestamp(rootTotalsFile) === timestamp) {
    console.log(`Snapshot ${timestamp} was already recorded`)
    process.exit(0)
}

const index = []
for (const project of root.projects) {
    const slug = slugOf(project.url)
    const releases = readJson(project.url)
    index.push({slug, name: project.name})

    appendCsv(path.join(dataDir, slug, 'totals.csv'), TOTALS_HEADER, [{timestamp, ...countsOf(releases.stats)}])

    const versionsFile = path.join(dataDir, slug, 'versions.csv')
    const keyOf = row => `${row.version}\n${row.source}\n${row.file}`
    const lastKnown = new Map()
    for (const row of carryForward(readCsv(versionsFile), keyOf, FILE_METADATA)) {
        lastKnown.set(keyOf(row), row)
    }
    const changed = []
    const seen = new Set()
    for (const release of releases.releases) {
        for (const file of filesOf(readJson(release.url))) {
            const row = {timestamp, version: release.name, ...file, downloads: String(file.downloads ?? 0)}
            const key = keyOf(row)
            seen.add(key)
            const previous = lastKnown.get(key)
            if (!previous || ['downloads', ...FILE_METADATA].some(column => previous[column] !== String(row[column]))) {
                changed.push(row)
            }
        }
    }
    // a file that is gone (a removed release or file) drops to zero, otherwise its downloads stay counted
    for (const [key, previous] of lastKnown) {
        if (!seen.has(key) && previous.downloads !== '0') {
            changed.push({...previous, timestamp, downloads: '0'})
        }
    }
    appendCsv(versionsFile, VERSIONS_HEADER, changed.map(row => {
        const previous = lastKnown.get(keyOf(row))
        return previous
            ? {...row, ...Object.fromEntries(FILE_METADATA.filter(column => previous[column] === row[column]).map(column => [column, '']))}
            : row
    }))
    console.log(`${project.name}: ${releases.stats.totalDownloads} downloads, ${changed.length} files changed`)
}

appendCsv(rootTotalsFile, TOTALS_HEADER, [{timestamp, ...countsOf(root.stats)}])

function csvFiles(dir) {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            return entry.name === '.git' ? [] : csvFiles(file)
        }
        return entry.name.endsWith('.csv') ? [file] : []
    })
}

// lets the stats page show how big the data files grow
const files = csvFiles(dataDir).map(file => ({
    path: path.relative(dataDir, file).split(path.sep).join('/'),
    bytes: fs.statSync(file).size,
    rows: readCsv(file).length
})).sort((a, b) => a.path.localeCompare(b.path))

index.sort((a, b) => a.name.localeCompare(b.name))
fs.writeFileSync(path.join(dataDir, 'index.json'), JSON.stringify({updatedAt: timestamp, projects: index, files}, null, 2) + '\n')
