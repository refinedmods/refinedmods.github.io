import {
    BarController,
    BarElement,
    CategoryScale,
    Chart,
    Filler,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    TimeScale,
    Tooltip
} from 'chart.js'
import 'chartjs-adapter-date-fns'
import {carryForward, parseCsv as parseCsvRows} from '../../scripts/csv.mjs'

Chart.register(BarController, BarElement, CategoryScale, Filler, Legend, LinearScale, LineController, LineElement, PointElement, TimeScale, Tooltip)

const SOURCES = ['github', 'modrinth', 'curseforge']
const SOURCE_NAMES = {github: 'GitHub', modrinth: 'Modrinth', curseforge: 'CurseForge'}
const DAY = 24 * 60 * 60 * 1000
const NUMERIC_COLUMNS = [...SOURCES, 'total', 'downloads']
const FILE_METADATA = ['name', 'loaders', 'gameVersions']
const LOADERS = {forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt'}
const UNKNOWN = 'Unknown'
const COLLAPSED_ROWS = 15
const MAX_MINECRAFT_BARS = 10
const BAR_HEIGHT = 28

const numberFormat = new Intl.NumberFormat('en')
const compactFormat = new Intl.NumberFormat('en', {notation: 'compact', maximumFractionDigits: 1})

// draws a vertical line at the hovered x so the tooltip reads as a crosshair
const crosshair = {
    id: 'crosshair',
    afterDatasetsDraw(chart) {
        const active = chart.tooltip?.getActiveElements()
        if (!active?.length) {
            return
        }
        const {ctx, chartArea} = chart
        const x = active[0].element.x
        ctx.save()
        ctx.strokeStyle = cssVar('--bs-secondary-color')
        ctx.globalAlpha = .5
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(x, chartArea.top)
        ctx.lineTo(x, chartArea.bottom)
        ctx.stroke()
        ctx.restore()
    }
}

let root
const state = {project: '', version: '', range: '90', metric: 'total', expanded: false}
const cache = new Map()
const charts = new Map()
let index = {projects: []}

function cssVar(name) {
    return getComputedStyle(root).getPropertyValue(name).trim()
}

const fileKey = row => `${row.version}\n${row.source}\n${row.file}`

function parseCsv(text) {
    const rows = parseCsvRows(text)
    // versions.csv only repeats what a file is built for when it changed
    if (rows.length > 0 && 'file' in rows[0]) {
        carryForward(rows, fileKey, FILE_METADATA)
    }
    return rows.map(values => {
        const row = {}
        for (const [column, value] of Object.entries(values)) {
            if (column === 'timestamp') {
                row.time = Date.parse(value.replace(/Z$/, ':00Z'))
            } else if (NUMERIC_COLUMNS.includes(column)) {
                row[column] = value === '' ? null : Number(value)
            } else {
                row[column] = value
            }
        }
        return row
    })
}

async function load(file) {
    if (!cache.has(file)) {
        cache.set(file, fetch(root.dataset.src + file).then(response => {
            if (!response.ok) {
                throw new Error(`${file}: ${response.status}`)
            }
            return file.endsWith('.json') ? response.json() : response.text().then(parseCsv)
        }))
    }
    return cache.get(file)
}

function rangeStart(rows) {
    const last = rows[rows.length - 1].time
    return state.range === 'all' ? rows[0].time : last - Number(state.range) * DAY
}

// the last row at or before the time, or the first row when the data starts after it
function valueAt(rows, time) {
    let found = rows[0]
    for (const row of rows) {
        if (row.time > time) {
            break
        }
        found = row
    }
    return found
}

// sums the growth between snapshots per UTC day, attributed to the day of the later snapshot
function perDay(rows, key) {
    const days = new Map()
    for (let i = 1; i < rows.length; i++) {
        const previous = rows[i - 1][key]
        const current = rows[i][key]
        if (previous === null || current === null) {
            continue
        }
        const day = Math.floor(rows[i].time / DAY) * DAY
        days.set(day, (days.get(day) ?? 0) + Math.max(0, current - previous))
    }
    return [...days].map(([x, y]) => ({x, y}))
}

function series(rows, key, start) {
    const visible = rows.filter(row => row.time >= start)
    if (state.metric === 'daily') {
        return perDay(rows, key).filter(point => point.x >= Math.floor(start / DAY) * DAY)
    }
    const points = visible.filter(row => row[key] !== null).map(row => ({x: row.time, y: row[key]}))
    // sparse rows: start the line at the value it had when the range starts
    const atStart = rows[0].time < start ? valueAt(rows, start)[key] : null
    if (atStart !== null && (points.length === 0 || points[0].x > start)) {
        points.unshift({x: start, y: atStart})
    }
    return points
}

function chartOptions(start, end, compact) {
    const textColor = cssVar('--bs-secondary-color')
    const gridColor = cssVar('--bs-border-color-translucent')
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: {mode: 'index', intersect: false},
        scales: {
            x: {
                type: 'time',
                min: start,
                max: end,
                time: {tooltipFormat: state.metric === 'daily' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm'},
                grid: {display: false},
                border: {color: gridColor},
                ticks: {color: textColor, maxTicksLimit: compact ? 4 : 8, maxRotation: 0}
            },
            y: {
                beginAtZero: state.metric === 'daily',
                grid: {color: gridColor},
                border: {display: false},
                ticks: {
                    color: textColor,
                    maxTicksLimit: compact ? 4 : 6,
                    callback: value => compactFormat.format(value)
                }
            }
        },
        plugins: {
            legend: {display: false},
            tooltip: {
                callbacks: {
                    label: context => `${context.dataset.label}: ${numberFormat.format(context.parsed.y)}`
                }
            }
        }
    }
}

function drawChart(canvas, label, color, data, start, end, compact, stepped) {
    const daily = state.metric === 'daily'
    const dataset = daily ? {
        type: 'bar',
        label,
        data,
        backgroundColor: color,
        borderRadius: {topLeft: 4, topRight: 4},
        borderSkipped: 'bottom',
        maxBarThickness: 24,
        categoryPercentage: .9,
        barPercentage: .9
    } : {
        type: 'line',
        label,
        data,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        pointRadius: data.length === 1 ? 4 : 0,
        pointHoverRadius: 4,
        pointHoverBorderWidth: 2,
        pointHoverBorderColor: cssVar('--bs-body-bg'),
        stepped: stepped ? 'after' : false,
        tension: 0
    }
    charts.get(canvas)?.destroy()
    charts.set(canvas, new Chart(canvas, {
        data: {datasets: [dataset]},
        options: chartOptions(start, end, compact),
        plugins: [crosshair]
    }))
}

function growth(rows, key, start) {
    const from = valueAt(rows, start)[key]
    const to = rows[rows.length - 1][key]
    return from === null || to === null ? null : to - from
}

function formatNumber(value) {
    return value === null || value === undefined ? '–' : numberFormat.format(value)
}

function rangeLabel() {
    return state.range === 'all' ? 'since tracking started' : `last ${state.range === '365' ? 'year' : state.range + ' days'}`
}

function showMessage(text) {
    const message = root.querySelector('#stats-message')
    message.textContent = text ?? ''
    message.classList.toggle('d-none', !text)
}

function renderTable(columns, rows) {
    const head = root.querySelector('#stats-breakdown-head')
    head.replaceChildren(...columns.map(column => {
        const th = document.createElement('th')
        th.scope = 'col'
        th.textContent = column.label
        if (column.numeric) {
            th.classList.add('num')
        }
        return th
    }))
    const visible = state.expanded ? rows : rows.slice(0, COLLAPSED_ROWS)
    root.querySelector('#stats-breakdown-body').replaceChildren(...visible.map(row => {
        const tr = document.createElement('tr')
        for (const column of columns) {
            const td = document.createElement('td')
            const value = row[column.key]
            if (value instanceof Node) {
                td.append(value)
            } else {
                td.textContent = column.numeric ? formatNumber(value) : value
            }
            if (column.numeric) {
                td.classList.add('num')
            }
            tr.append(td)
        }
        return tr
    }))
    const more = root.querySelector('#stats-breakdown-more')
    more.classList.toggle('d-none', rows.length <= COLLAPSED_ROWS)
    more.textContent = state.expanded ? 'Show fewer' : `Show all ${rows.length}`
}

const platformColumns = SOURCES.map(source => ({key: source, label: SOURCE_NAMES[source], numeric: true}))

async function renderProjectsTable(start) {
    const rows = await Promise.all(index.projects.map(async project => {
        const totals = await load(`${project.slug}/totals.csv`)
        const latest = totals[totals.length - 1]
        const link = document.createElement('a')
        link.href = '#' + project.slug
        link.textContent = project.name
        return {
            name: link,
            total: latest.total,
            range: growth(totals, 'total', start),
            ...Object.fromEntries(SOURCES.map(source => [source, latest[source]]))
        }
    }))
    rows.sort((a, b) => (b.range ?? 0) - (a.range ?? 0) || b.total - a.total)
    root.querySelector('#stats-breakdown-title').textContent = 'Projects'
    renderTable([
        {key: 'name', label: 'Project'},
        {key: 'range', label: `Downloads ${rangeLabel()}`, numeric: true},
        {key: 'total', label: 'Total', numeric: true},
        ...platformColumns
    ], rows)
}

const historyCache = new Map()

// the history of each version, as rows with the downloads per platform and in total at every change, in the order
// the versions were first recorded
async function versionHistory(slug) {
    if (!historyCache.has(slug)) {
        historyCache.set(slug, load(`${slug}/versions.csv`).then(buildVersionHistory))
    }
    return historyCache.get(slug)
}

function buildVersionHistory(fileRows) {
    const byVersion = new Map()
    for (const row of fileRows) {
        if (!byVersion.has(row.version)) {
            byVersion.set(row.version, [])
        }
        byVersion.get(row.version).push(row)
    }
    const history = new Map()
    for (const [version, rows] of byVersion) {
        const sources = new Set(rows.map(row => row.source))
        const current = new Map()
        const result = []
        for (const row of rows) {
            current.set(fileKey(row), row)
            const sums = Object.fromEntries(SOURCES.map(source => [source, sources.has(source) ? 0 : null]))
            for (const file of current.values()) {
                sums[file.source] += file.downloads
            }
            const point = {time: row.time, ...sums, total: SOURCES.reduce((sum, source) => sum + (sums[source] ?? 0), 0)}
            if (result.length > 0 && result[result.length - 1].time === row.time) {
                result[result.length - 1] = point
            } else {
                result.push(point)
            }
        }
        history.set(version, result)
    }
    return history
}

function splitList(value) {
    return value ? value.split(';') : []
}

function compareMinecraftVersions(a, b) {
    const x = a.split('.').map(Number)
    const y = b.split('.').map(Number)
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const difference = (x[i] ?? 0) - (y[i] ?? 0)
        if (difference !== 0) {
            return difference
        }
    }
    return 0
}

// a file built for several Minecraft versions cannot have its downloads split, so they go to the newest one
function newestMinecraftVersion(gameVersions) {
    const versions = gameVersions.filter(version => /^\d+(\.\d+)+$/.test(version))
    return versions.sort(compareMinecraftVersions).pop() ?? UNKNOWN
}

function loaderLabel(names) {
    const loaders = new Set(names.map(name => LOADERS[name.toLowerCase()]).filter(Boolean))
    // on Minecraft 1.20.1 NeoForge could load Forge mods, so those files are tagged with both: they are Forge files
    if (loaders.has('Forge')) {
        loaders.delete('NeoForge')
    }
    return loaders.size > 0 ? [...loaders].sort().join(' / ') : UNKNOWN
}

const DEVELOPER_JAR = /-(sources|javadoc|api|common|platform)/i
const LOADER_IN_NAME = /-(neoforge|forge|fabric|quilt)-/i

// the mod loader and Minecraft version of each file of a release, in the same order: null for the developer jars
// on GitHub (sources, API, libraries and the like), which are not what players download
function classifyFiles(files) {
    // when some jars of a release name their loader, the ones that do not are the common code and libraries
    const loaderJars = files.some(file => file.source === 'github' && LOADER_IN_NAME.test(file.name))
    const targets = files.map(file => file.source === 'github' ? null : {
        // CurseForge lists the mod loaders among the game versions
        loader: loaderLabel(splitList(file.source === 'modrinth' ? file.loaders : file.gameVersions)),
        minecraft: newestMinecraftVersion(splitList(file.gameVersions))
    })
    const platformTargets = targets.filter(Boolean)
    const platformLoaders = [...new Set(platformTargets.map(target => target.loader))]
    files.forEach((file, i) => {
        if (file.source !== 'github') {
            return
        }
        const match = file.name.match(LOADER_IN_NAME)
        if (DEVELOPER_JAR.test(file.name) || (!match && loaderJars)) {
            return
        }
        let loader
        if (match) {
            loader = LOADERS[match[1].toLowerCase()]
        } else if (platformLoaders.length === 1) {
            // a release with a single jar for a single loader
            loader = platformLoaders[0]
        } else {
            // nothing says what the jar is for
            return
        }
        // GitHub assets have no Minecraft version: take it from the files of the release for the same loader
        const sameLoader = platformTargets.filter(target => target.loader.split(' / ').includes(loader))
        const minecraft = [...new Set((sameLoader.length > 0 ? sameLoader : platformTargets).map(target => target.minecraft))]
            .filter(version => version !== UNKNOWN).sort(compareMinecraftVersions).pop() ?? UNKNOWN
        targets[i] = {loader, minecraft}
    })
    for (const target of targets.filter(Boolean)) {
        // Forge was the only mod loader before Minecraft 1.14, and old files often do not say so
        if (target.loader === UNKNOWN && target.minecraft !== UNKNOWN && compareMinecraftVersions(target.minecraft, '1.14') < 0) {
            target.loader = 'Forge'
        }
    }
    return targets
}

function versionLink(slug, version) {
    const link = document.createElement('a')
    link.href = `#${slug}/${encodeURIComponent(version)}`
    link.textContent = version
    return link
}

async function renderVersionsTable(slug, start) {
    const history = await versionHistory(slug)
    const firstSnapshot = Math.min(...[...history.values()].map(rows => rows[0].time))
    const rows = [...history].map(([version, versionRows]) => {
        const latest = versionRows[versionRows.length - 1]
        // a version that first shows up after tracking started is new: everything it has is growth
        const isNew = versionRows[0].time > firstSnapshot
        const base = versionRows[0].time > start ? (isNew ? null : versionRows[0]) : valueAt(versionRows, start)
        return {
            version: versionLink(slug, version),
            total: latest.total,
            range: latest.total - (base?.total ?? 0),
            ...Object.fromEntries(SOURCES.map(source => [source, latest[source]]))
        }
    })
    rows.sort((a, b) => b.range - a.range || b.total - a.total)
    root.querySelector('#stats-breakdown-title').textContent = 'Versions'
    renderTable([
        {key: 'version', label: 'Version'},
        {key: 'range', label: `Downloads ${rangeLabel()}`, numeric: true},
        {key: 'total', label: 'Total', numeric: true},
        ...platformColumns
    ], rows)
}

// the history of one version as snapshots: rows are only recorded when a count changed, so the last value is
// carried forward to the latest snapshot, and a version released after tracking started begins at zero
function versionSeries(versionRows, projectTotals) {
    const rows = [...versionRows]
    const first = rows[0]
    const before = projectTotals.filter(row => row.time < first.time).pop()
    if (before) {
        rows.unshift({time: before.time, ...Object.fromEntries([...SOURCES, 'total'].map(key => [key, first[key] === null ? null : 0]))})
    }
    const latestTime = projectTotals[projectTotals.length - 1].time
    if (rows[rows.length - 1].time < latestTime) {
        rows.push({...rows[rows.length - 1], time: latestTime})
    }
    return rows
}

function renderVersionHistoryTable(versionRows, start) {
    const rows = []
    for (let i = versionRows.length - 1; i >= 1; i--) {
        const row = versionRows[i]
        if (row.time < start) {
            break
        }
        // the carried forward row is not a change
        if (row.total === versionRows[i - 1].total && SOURCES.every(source => row[source] === versionRows[i - 1][source])) {
            continue
        }
        rows.push({
            time: new Date(row.time).toISOString().slice(0, 16).replace('T', ' '),
            change: row.total - versionRows[i - 1].total,
            total: row.total,
            ...Object.fromEntries(SOURCES.map(source => [source, row[source]]))
        })
    }
    root.querySelector('#stats-breakdown-title').textContent = 'Changes'
    renderTable([
        {key: 'time', label: 'Recorded at (UTC)'},
        {key: 'change', label: 'New downloads', numeric: true},
        {key: 'total', label: 'Total', numeric: true},
        ...platformColumns
    ], rows)
}

async function renderVersionSelect() {
    const select = root.querySelector('#stats-version')
    select.classList.toggle('d-none', !state.project)
    if (!state.project) {
        return
    }
    if (select.dataset.project !== state.project) {
        const versions = [...(await versionHistory(state.project)).keys()].reverse()
        select.replaceChildren(new Option('All versions', ''), ...versions.map(version => new Option(version, version)))
        select.dataset.project = state.project
    }
    select.value = state.version
}

const MAX_TIMELINE_SERIES = 7

// every file of the projects in view, with its rows and its mod loader and Minecraft version
async function classifiedFiles() {
    const slugs = state.project ? [state.project] : index.projects.map(project => project.slug)
    const files = []
    for (const slug of slugs) {
        let rows
        try {
            rows = await load(`${slug}/versions.csv`)
        } catch (e) {
            continue
        }
        if (rows.length === 0) {
            continue
        }
        // files are recorded since the first snapshot of the file, which can be later than the one of the totals
        const firstSnapshot = rows[0].time
        const byFile = new Map()
        for (const row of rows) {
            if (!byFile.has(fileKey(row))) {
                byFile.set(fileKey(row), [])
            }
            byFile.get(fileKey(row)).push(row)
        }
        const byVersion = new Map()
        for (const fileRows of byFile.values()) {
            const version = fileRows[0].version
            if (!byVersion.has(version)) {
                byVersion.set(version, [])
            }
            byVersion.get(version).push(fileRows)
        }
        for (const versionFiles of byVersion.values()) {
            const targets = classifyFiles(versionFiles.map(fileRows => fileRows[fileRows.length - 1]))
            versionFiles.forEach((fileRows, i) => {
                if (targets[i]) {
                    files.push({...targets[i], rows: fileRows, firstSnapshot})
                }
            })
        }
    }
    return files
}

// the downloads per mod loader and Minecraft version of each file in the range (all time for the whole range), or
// the average per day over the range
async function targetValues(start, end) {
    const daily = state.metric === 'daily'
    const allTime = !daily && state.range === 'all'
    const files = await classifiedFiles()
    const values = files.map(({loader, minecraft, rows, firstSnapshot}) => {
        const latest = rows[rows.length - 1].downloads
        let inRange = latest
        if (!allTime) {
            // rows are only recorded on a change: a file first recorded after tracking started is new
            const base = rows[0].time > start
                ? (rows[0].time > firstSnapshot ? 0 : rows[0].downloads)
                : valueAt(rows, start).downloads
            inRange = latest - base
        }
        return {loader, minecraft, downloads: inRange}
    })
    const firstSnapshot = Math.min(...files.map(file => file.firstSnapshot))
    const days = Math.max((end - Math.max(start, firstSnapshot)) / DAY, 0)
    if (daily) {
        values.forEach(value => value.downloads = days < 1 ? 0 : value.downloads / days)
    }
    return values
}

const WEEK = 7 * DAY
// the Unix epoch was a Thursday: weeks start on the Monday before it
const FIRST_MONDAY = -3 * DAY
// ranges longer than this show a bar per week instead of per day, so the bars stay readable
const MAX_DAILY_BARS = 120

// the downloads per Minecraft version per day (or week for long ranges): the growth between snapshots, added up for
// the UTC day (or week) of the later snapshot, so every bar covers the same time however many snapshots it has
async function renderMinecraftTimeline(start, end) {
    const card = root.querySelector('#stats-minecraft-timeline')
    if (!card) {
        return
    }
    card.classList.toggle('d-none', !!state.version)
    if (state.version) {
        return
    }
    const bucketSize = end - start > MAX_DAILY_BARS * DAY ? WEEK : DAY
    const bucketOf = time => bucketSize === WEEK
        ? Math.floor((time - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY
        : Math.floor(time / DAY) * DAY
    const byTime = new Map()
    const inRange = new Map()
    for (const {minecraft, rows, firstSnapshot} of await classifiedFiles()) {
        // files only released on GitHub say no Minecraft version
        if (minecraft === UNKNOWN) {
            continue
        }
        rows.forEach((row, i) => {
            if (row.time <= start || row.time > end) {
                return
            }
            // a file first recorded after tracking started is new: all its downloads are growth
            const previous = i > 0 ? rows[i - 1].downloads : (row.time > firstSnapshot ? 0 : null)
            // a file that is gone drops to zero: that is no download
            const growth = previous === null ? 0 : row.downloads - previous
            if (growth <= 0) {
                return
            }
            const bucket = bucketOf(row.time)
            if (!byTime.has(bucket)) {
                byTime.set(bucket, new Map())
            }
            const atTime = byTime.get(bucket)
            atTime.set(minecraft, (atTime.get(minecraft) ?? 0) + growth)
            inRange.set(minecraft, (inRange.get(minecraft) ?? 0) + growth)
        })
    }
    root.querySelector('#stats-minecraft-timeline-empty').classList.toggle('d-none', byTime.size > 0)
    // the most downloaded versions in the range, newest first, so the colors keep the order of the versions
    const shown = [...inRange].sort((a, b) => b[1] - a[1]).slice(0, MAX_TIMELINE_SERIES).map(([version]) => version)
        .sort((a, b) => a === UNKNOWN ? 1 : b === UNKNOWN ? -1 : compareMinecraftVersions(b, a))
    const other = 'Other versions'
    const series = inRange.size > shown.length ? [...shown, other] : shown
    const times = [...byTime.keys()].sort((a, b) => a - b)
    const datasets = series.map((version, i) => ({
        label: version,
        data: times.map(time => {
            const atTime = byTime.get(time)
            const y = version === other
                ? [...atTime].filter(([key]) => !shown.includes(key)).reduce((sum, [, value]) => sum + value, 0)
                : atTime.get(version) ?? 0
            return {x: time, y}
        }),
        backgroundColor: cssVar(version === other ? '--stats-series-other' : `--stats-series-${i + 1}`),
        borderColor: cssVar('--bs-body-bg'),
        borderWidth: {top: 1},
        borderSkipped: 'bottom',
        barPercentage: .9,
        categoryPercentage: 1
    }))
    // a bar is drawn at the start of its day or week: leave half a bucket of room on both sides
    const first = times[0] ?? bucketOf(start)
    const last = times[times.length - 1] ?? bucketOf(end)
    const options = chartOptions(first - bucketSize / 2, last + bucketSize / 2, false)
    options.scales.x.stacked = true
    options.scales.x.offset = false
    options.scales.y.stacked = true
    options.scales.y.beginAtZero = true
    options.scales.x.time.tooltipFormat = bucketSize === WEEK ? "'Week of' yyyy-MM-dd" : 'yyyy-MM-dd'
    options.plugins.legend = {
        display: true,
        position: 'top',
        align: 'start',
        labels: {color: cssVar('--bs-body-color'), boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 2}
    }
    options.plugins.tooltip.itemSort = (a, b) => b.parsed.y - a.parsed.y
    options.plugins.tooltip.filter = item => item.parsed.y > 0
    options.plugins.tooltip.callbacks.footer = items =>
        `Total: ${numberFormat.format(items.reduce((sum, item) => sum + item.parsed.y, 0))}`
    const canvas = root.querySelector('#stats-chart-minecraft-timeline')
    charts.get(canvas)?.destroy()
    charts.set(canvas, new Chart(canvas, {type: 'bar', data: {datasets}, options, plugins: [crosshair]}))
}

// the downloads of each mod loader and Minecraft version
async function renderTargets(start, end) {
    const section = root.querySelector('#stats-targets')
    if (!section) {
        return
    }
    const values = state.version ? [] : await targetValues(start, end)
    section.classList.toggle('d-none', values.length === 0)
    if (values.length === 0) {
        return
    }
    const loaders = new Map()
    const minecraftVersions = new Map()
    for (const {loader, minecraft, downloads} of values) {
        // files that say no mod loader only count for the Minecraft version
        if (loader !== UNKNOWN) {
            loaders.set(loader, (loaders.get(loader) ?? 0) + downloads)
        }
        // files only released on GitHub say no Minecraft version: they only count for the mod loader
        if (minecraft !== UNKNOWN) {
            minecraftVersions.set(minecraft, (minecraftVersions.get(minecraft) ?? 0) + downloads)
        }
    }
    const sorted = map => [...map].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
    let minecraft = sorted(minecraftVersions)
    if (minecraft.length > MAX_MINECRAFT_BARS) {
        const rest = minecraft.slice(MAX_MINECRAFT_BARS - 1).reduce((sum, [, value]) => sum + value, 0)
        minecraft = [...minecraft.slice(0, MAX_MINECRAFT_BARS - 1), [`Other versions`, rest]]
    }
    const daily = state.metric === 'daily'
    const allTime = !daily && state.range === 'all'
    const suffix = daily ? `: downloads per day, ${rangeLabel()}` : (allTime ? ': total downloads' : `: downloads ${rangeLabel()}`)
    root.querySelector('#stats-title-minecraft').textContent = 'By Minecraft version' + suffix
    root.querySelector('#stats-title-loader').textContent = 'By mod loader' + suffix
    drawBars('minecraft', minecraft)
    drawBars('loader', sorted(loaders))
}

function drawBars(name, entries) {
    const canvas = root.querySelector(`#stats-chart-${name}`)
    root.querySelector(`#stats-chart-${name}-wrapper`).style.height = `${Math.max(entries.length, 1) * BAR_HEIGHT + 40}px`
    const textColor = cssVar('--bs-secondary-color')
    const gridColor = cssVar('--bs-border-color-translucent')
    charts.get(canvas)?.destroy()
    charts.set(canvas, new Chart(canvas, {
        type: 'bar',
        data: {
            labels: entries.map(([label]) => label),
            datasets: [{
                label: 'Downloads',
                data: entries.map(([, value]) => Math.round(value)),
                backgroundColor: cssVar('--stats-total'),
                borderRadius: {topRight: 4, bottomRight: 4},
                borderSkipped: 'start',
                barPercentage: .8,
                categoryPercentage: .9
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            scales: {
                x: {
                    beginAtZero: true,
                    grid: {color: gridColor},
                    border: {display: false},
                    ticks: {color: textColor, maxTicksLimit: 5, callback: value => compactFormat.format(value)}
                },
                y: {
                    grid: {display: false},
                    border: {color: gridColor},
                    ticks: {color: cssVar('--bs-body-color')}
                }
            },
            plugins: {
                legend: {display: false},
                tooltip: {
                    callbacks: {
                        label: context => `${numberFormat.format(context.parsed.x)} downloads${state.metric === 'daily' ? ' per day' : ''}`
                    }
                }
            }
        }
    }))
}

async function render() {
    let totals
    let projectTotals
    try {
        totals = await load(state.project ? `${state.project}/totals.csv` : 'totals.csv')
        projectTotals = totals
        await renderVersionSelect()
        if (state.version) {
            const versionRows = (await versionHistory(state.project)).get(state.version)
            if (versionRows) {
                totals = versionSeries(versionRows, projectTotals)
            } else {
                state.version = ''
                root.querySelector('#stats-version').value = ''
            }
        }
    } catch (e) {
        showMessage('No download stats have been recorded yet.')
        return
    }
    const stepped = !!state.version
    const end = totals[totals.length - 1].time
    const start = rangeStart(totals)
    const days = Math.max((end - Math.max(start, totals[0].time)) / DAY, 0)

    if (totals.length < 2) {
        showMessage(`Download stats are recorded twice a day since ${new Date(totals[0].time).toISOString().slice(0, 10)}. The charts fill in as more snapshots come in.`)
    } else if (state.range !== 'all' && totals[0].time > start) {
        showMessage(`Tracking started on ${new Date(totals[0].time).toISOString().slice(0, 10)}, so this range is shorter than selected.`)
    } else {
        showMessage(null)
    }

    const rangeGrowth = growth(totals, 'total', start)
    root.querySelector('#stats-tile-total').textContent = formatNumber(totals[totals.length - 1].total)
    root.querySelector('#stats-tile-range-label').textContent = `Downloads ${rangeLabel()}`
    root.querySelector('#stats-tile-range').textContent = totals.length < 2 ? '–' : formatNumber(rangeGrowth)
    root.querySelector('#stats-tile-average').textContent = days < 1 ? '–' : formatNumber(Math.round(rangeGrowth / days))

    const projectName = index.projects.find(project => project.slug === state.project)?.name
    const name = state.version ? `${projectName} ${state.version}` : (projectName ?? 'All projects')
    root.querySelector('#stats-main-title').textContent =
        `${name}: ${state.metric === 'daily' ? 'downloads per day' : 'total downloads'}`

    const chartStart = state.metric === 'daily' ? Math.floor(Math.max(start, totals[0].time) / DAY) * DAY : Math.max(start, totals[0].time)
    const chartEnd = state.metric === 'daily' ? Math.floor(end / DAY) * DAY + DAY : end
    drawChart(root.querySelector('#stats-chart-total'), 'Downloads', cssVar('--stats-total'),
        series(totals, 'total', start), chartStart, chartEnd, false, stepped)
    await renderMinecraftTimeline(start, end)
    await renderTargets(start, end)

    if (state.version) {
        renderVersionHistoryTable(totals, start)
    } else if (state.project) {
        await renderVersionsTable(state.project, start)
    } else {
        await renderProjectsTable(start)
    }
}

function formatBytes(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`
    }
    const units = ['KB', 'MB', 'GB']
    let value = bytes / 1024
    let unit = 0
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit++
    }
    return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}

function renderFiles() {
    const files = index.files ?? []
    if (files.length === 0) {
        return
    }
    const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0)
    const element = root.querySelector('#stats-files')
    element.textContent = `Data files: ${formatBytes(totalBytes)} in total, last updated ${index.updatedAt.replace('T', ' ').replace('Z', ' UTC')}.`
    element.classList.remove('d-none')
}

// #<project slug> or #<project slug>/<version>
function readHash() {
    const [slug, version] = location.hash.slice(1).split('/').map(decodeURIComponent)
    state.project = index.projects.some(project => project.slug === slug) ? slug : ''
    state.version = state.project && version ? version : ''
    state.expanded = false
    root.querySelector('#stats-project').value = state.project
}

export async function initStats(element) {
    root = element
    try {
        index = await load('index.json')
    } catch (e) {
        showMessage('No download stats have been recorded yet.')
        return
    }
    const select = root.querySelector('#stats-project')
    for (const project of index.projects) {
        select.append(new Option(project.name, project.slug))
    }
    select.addEventListener('change', () => {
        location.hash = select.value
    })
    const versionSelect = root.querySelector('#stats-version')
    versionSelect.addEventListener('change', () => {
        location.hash = versionSelect.value ? `${state.project}/${encodeURIComponent(versionSelect.value)}` : state.project
    })
    window.addEventListener('hashchange', () => {
        readHash()
        render()
    })
    for (const name of ['range', 'metric']) {
        root.querySelectorAll(`input[name="stats-${name}"]`).forEach(input => input.addEventListener('change', () => {
            state[name] = input.value
            render()
        }))
    }
    root.querySelector('#stats-breakdown-more').addEventListener('click', () => {
        state.expanded = !state.expanded
        render()
    })
    // repaint with the colors of the other theme when it is switched
    new MutationObserver(() => render()).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-bs-theme']
    })
    renderFiles()
    readHash()
    await render()
}
