import 'bootstrap';
import tippy from 'tippy.js';
import 'tippy.js/dist/tippy.css';
import "tippy.js/themes/material.css";
import docsearch from '@docsearch/js';
import '@docsearch/css';

const expandButton = document.querySelector('#nav-expand-button')
if (expandButton) {
    const collapsableNavItems = document.querySelectorAll('.nav-collapse')

    function isAllExpanded() {
        return Array.from(collapsableNavItems).every(toggle => toggle.classList.contains('show'))
    }

    const expandIcon = expandButton.querySelector('.bi')
    expandButton.addEventListener('click', () => {
        if (isAllExpanded()) {
            collapsableNavItems.forEach(btn => btn.classList.remove('show'))
            document.querySelectorAll('.btn-toggle').forEach(btn => {
                btn.setAttribute('aria-expanded', 'false')
                btn.classList.remove('collapsed')
            })
        } else {
            collapsableNavItems.forEach(btn => btn.classList.add('show'))
            document.querySelectorAll('.btn-toggle').forEach(btn => {
                btn.setAttribute('aria-expanded', 'true')
                btn.classList.add('collapsed')
            })
        }
        updateExpandedState(isAllExpanded())
    })

    collapsableNavItems.forEach(btn => {
        btn.addEventListener('shown.bs.collapse', () => {
            updateExpandedState(isAllExpanded())
        })
        btn.addEventListener('hidden.bs.collapse', () => {
            updateExpandedState(false)
        })
    });

    updateExpandedState(isAllExpanded())

    function updateExpandedState(allExpanded) {
        if (expandIcon.classList.contains('bi-arrows-expand')) {
            expandIcon.classList.remove('bi-arrows-expand')
        }
        if (expandIcon.classList.contains('bi-arrows-collapse')) {
            expandIcon.classList.remove('bi-arrows-collapse')
        }
        expandIcon.classList.add(allExpanded ? 'bi-arrows-collapse' : 'bi-arrows-expand')
        expandButton.setAttribute('aria-label', allExpanded ? 'Collapse all' : 'Expand all')
    }
}

document.querySelector('main').querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(item => {
    if (!item.hasAttribute('id')) {
        return
    }
    const anchor = document.createElement('a')
    anchor.setAttribute('href', '#' + item.id)
    anchor.classList.add('invisible')
    anchor.style.paddingLeft = '5px'
    anchor.innerHTML = '<i class="bi bi-link"></i>'
    item.addEventListener('mouseenter', () => {
        anchor.classList.remove('invisible')
    });
    item.addEventListener('mouseleave', () => {
        anchor.classList.add('invisible')
    });
    item.appendChild(anchor)
})

tippy('a[data-icon-id]', {
    content(reference) {
        const id = reference.getAttribute('data-icon-id')
        const template = document.getElementById('icon-' + id)
        return template.innerHTML
    },
    placement: 'right',
    theme: 'material',
    allowHTML: true,
})

docsearch({
    appId: 'Q75KY3PFVW',
    apiKey: '4984e05899a5559701b041f7fd00a9dc',
    indices: ['refinedmods'],
    insights: true,
    container: '#search-container'
});

tippy('.recipe-item', {
    content(reference) {
        const title = reference.getAttribute('title')
        reference.removeAttribute('title')
        return title
    },
    theme: 'material',
})

const cyclingRecipeSlots = Array.from(document.querySelectorAll('.recipe-slot'))
    .filter(slot => slot.querySelectorAll('.recipe-item').length > 1)
if (cyclingRecipeSlots.length > 0) {
    let recipeCycle = 0
    setInterval(() => {
        recipeCycle++
        cyclingRecipeSlots.forEach(slot => {
            const items = slot.querySelectorAll('.recipe-item')
            items.forEach((item, index) => {
                item.hidden = index !== recipeCycle % items.length
            })
        })
    }, 1000)
}

const statsElement = document.getElementById('stats')
if (statsElement) {
    import('./stats.js').then(({initStats}) => initStats(statsElement))
}

const sidebar = document.getElementById('sidebar')
if (sidebar) {
    sidebar.addEventListener('shown.bs.offcanvas', () => {
        const active = sidebar.querySelector('a.active')
        if (active) {
            active.scrollIntoView({block: 'center'})
        }
    })
}

const sidebarResizer = document.querySelector('.sidebar-resizer')
if (sidebar && sidebarResizer) {
    const minWidth = 200
    const keyboardStep = 20

    function setSidebarWidth(width) {
        const clamped = Math.round(Math.min(Math.max(width, minWidth), window.innerWidth / 2))
        sidebar.style.setProperty('--sidebar-width', clamped + 'px')
        sidebarResizer.setAttribute('aria-valuenow', String(clamped))
        return clamped
    }

    function saveSidebarWidth() {
        localStorage.setItem('sidebar-width', String(Math.round(sidebar.getBoundingClientRect().width)))
    }

    sidebarResizer.setAttribute('aria-valuemin', String(minWidth))
    sidebarResizer.setAttribute('aria-valuenow', String(Math.round(sidebar.getBoundingClientRect().width)))

    sidebarResizer.addEventListener('pointerdown', event => {
        event.preventDefault()
        sidebarResizer.setPointerCapture(event.pointerId)
        sidebarResizer.classList.add('active')
    })
    sidebarResizer.addEventListener('pointermove', event => {
        if (sidebarResizer.hasPointerCapture(event.pointerId)) {
            setSidebarWidth(event.clientX - sidebar.getBoundingClientRect().left)
        }
    })
    for (const type of ['pointerup', 'pointercancel']) {
        sidebarResizer.addEventListener(type, event => {
            if (!sidebarResizer.hasPointerCapture(event.pointerId)) {
                return
            }
            sidebarResizer.releasePointerCapture(event.pointerId)
            sidebarResizer.classList.remove('active')
            saveSidebarWidth()
        })
    }
    sidebarResizer.addEventListener('keydown', event => {
        const direction = {ArrowLeft: -1, ArrowRight: 1}[event.key]
        if (direction) {
            event.preventDefault()
            setSidebarWidth(sidebar.getBoundingClientRect().width + direction * keyboardStep)
            saveSidebarWidth()
        }
    })
    // double-click resets the sidebar to its default width
    sidebarResizer.addEventListener('dblclick', () => {
        sidebar.style.removeProperty('--sidebar-width')
        localStorage.removeItem('sidebar-width')
        sidebarResizer.setAttribute('aria-valuenow', String(Math.round(sidebar.getBoundingClientRect().width)))
    })
}
