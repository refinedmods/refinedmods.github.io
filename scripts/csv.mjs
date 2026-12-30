// CSV as used by the download stats: a header row, then one row per line. Values that contain a comma, a quote or
// a line break are quoted, with quotes doubled. Shared by the recorder and the stats page.

export function formatCsvValue(value) {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function formatCsvRow(columns, row) {
    return columns.map(column => formatCsvValue(row[column])).join(',') + '\n'
}

function parseLines(text) {
    const lines = []
    let values = []
    let value = ''
    let quoted = false
    for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') {
                value += '"'
                i++
            } else if (c === '"') {
                quoted = false
            } else {
                value += c
            }
        } else if (c === '"') {
            quoted = true
        } else if (c === ',') {
            values.push(value)
            value = ''
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') {
                i++
            }
            values.push(value)
            lines.push(values)
            values = []
            value = ''
        } else {
            value += c
        }
    }
    if (value.length > 0 || values.length > 0) {
        values.push(value)
        lines.push(values)
    }
    return lines.filter(line => line.length > 1 || line[0] !== '')
}

// the rows as objects keyed by the header, with every value as a string
export function parseCsv(text) {
    const [header, ...lines] = parseLines(text)
    if (!header) {
        return []
    }
    return lines.map(values => Object.fromEntries(header.map((column, i) => [column, values[i] ?? ''])))
}

// fills the empty values of the columns from the previous row with the same key: files only repeat a value when it
// changed. Rows are changed in place and returned.
export function carryForward(rows, keyOf, columns) {
    const previous = new Map()
    for (const row of rows) {
        const key = keyOf(row)
        const last = previous.get(key)
        if (last) {
            for (const column of columns) {
                if (row[column] === '') {
                    row[column] = last[column]
                }
            }
        }
        previous.set(key, row)
    }
    return rows
}
