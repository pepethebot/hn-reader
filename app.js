(() => {
  'use strict'

  const API_BASE = 'https://hacker-news.firebaseio.com/v0'
  const HN_ITEM_BASE = 'https://news.ycombinator.com/item?id='
  const PAGE_SIZE = 24
  const TOP_COMMENT_BATCH = 8
  const REPLY_BATCH = 4
  const SAVED_STORAGE_KEY = 'nightline-saved-stories'
  const THEME_STORAGE_KEY = 'nightline-theme'

  const FEEDS = {
    top: {
      endpoint: 'topstories',
      label: 'Top stories'
    },
    new: {
      endpoint: 'newstories',
      label: 'Newest stories'
    },
    best: {
      endpoint: 'beststories',
      label: 'Best stories'
    },
    ask: {
      endpoint: 'askstories',
      label: 'Ask HN'
    },
    show: {
      endpoint: 'showstories',
      label: 'Show HN'
    },
    jobs: {
      endpoint: 'jobstories',
      label: 'Jobs'
    },
    saved: {
      endpoint: null,
      label: 'Saved stories'
    }
  }

  const state = {
    feed: 'top',
    ids: [],
    items: [],
    renderedCount: 0,
    loadingFeed: false,
    loadingMore: false,
    search: '',
    selectedId: null,
    requestSeq: 0,
    panelSeq: 0,
    lastUpdated: null,
    savedIds: loadSavedIds(),
    observer: null
  }

  const els = {
    searchInput: document.getElementById('searchInput'),
    clearSearch: document.getElementById('clearSearch'),
    refreshButton: document.getElementById('refreshButton'),
    themeToggle: document.getElementById('themeToggle'),
    navItems: Array.from(document.querySelectorAll('[data-feed]')),
    savedCount: document.getElementById('savedCount'),
    feedTitle: document.getElementById('feedTitle'),
    visibleCount: document.getElementById('visibleCount'),
    lastUpdated: document.getElementById('lastUpdated'),
    statusBanner: document.getElementById('statusBanner'),
    storyList: document.getElementById('storyList'),
    sentinel: document.getElementById('sentinel'),
    loadMoreButton: document.getElementById('loadMoreButton'),
    storyPanel: document.getElementById('storyPanel'),
    panelBack: document.getElementById('panelBack'),
    panelHN: document.getElementById('panelHN'),
    panelCopy: document.getElementById('panelCopy'),
    panelTitle: document.getElementById('panelTitle'),
    panelMeta: document.getElementById('panelMeta'),
    panelSave: document.getElementById('panelSave'),
    panelText: document.getElementById('panelText'),
    commentCount: document.getElementById('commentCount'),
    commentsList: document.getElementById('commentsList'),
    shortcutDialog: document.getElementById('shortcutDialog'),
    toast: document.getElementById('toast')
  }

  const icons = {
    comments: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/></svg>',
    save: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 18V4a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 16 4v14l-6-4Z"/></svg>',
    copy: '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><rect x="7" y="7" width="9" height="10" rx="2"/><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/></svg>'
  }

  init()

  function init() {
    bindEvents()
    setupInfiniteScroll()
    updateSavedCount()
    updateThemeColor()
    window.addEventListener('hashchange', handleHashChange)
    selectFeed(getFeedFromHash())
  }

  function bindEvents() {
    els.navItems.forEach((button) => {
      button.addEventListener('click', () => navigateToFeed(button.dataset.feed))
    })

    els.refreshButton.addEventListener('click', () => {
      refreshFeed()
    })

    els.themeToggle.addEventListener('click', toggleTheme)

    els.loadMoreButton.addEventListener('click', () => {
      loadMoreStories()
    })

    let searchTimer = null
    els.searchInput.addEventListener('input', () => {
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(() => {
        state.search = els.searchInput.value.trim()
        els.clearSearch.hidden = state.search.length === 0
        renderStories()
      }, 120)
    })

    els.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && els.searchInput.value) {
        event.stopPropagation()
        clearSearch()
      }
    })

    els.clearSearch.addEventListener('click', clearSearch)

    els.storyList.addEventListener('click', handleStoryListClick)
    els.storyList.addEventListener('keydown', handleStoryListKeydown)

    document.querySelector('[data-close-panel]').addEventListener('click', closeStoryPanel)
    els.storyPanel.addEventListener('close', () => {
      state.panelSeq += 1
      document.body.appendChild(els.toast)
    })
    document.getElementById('shortcuts').addEventListener('click', () => els.shortcutDialog.showModal())

    document.querySelector('[data-close-shortcuts]').addEventListener('click', () => {
      els.shortcutDialog.close()
    })

    document.addEventListener('keydown', handleGlobalKeydown)
  }

  function setupInfiniteScroll() {
    state.observer = new IntersectionObserver((entries) => {
      if (!state.search && entries.some((entry) => entry.isIntersecting)) {
        loadMoreStories()
      }
    }, { rootMargin: '560px 0px' })
    state.observer.observe(els.sentinel)
  }

  function getFeedFromHash() {
    const feedId = window.location.hash.replace(/^#\/?/, '')
    return FEEDS[feedId] ? feedId : 'top'
  }

  function navigateToFeed(feedId) {
    if (!FEEDS[feedId] || feedId === state.feed) return

    if (getFeedFromHash() === feedId) {
      selectFeed(feedId)
    } else {
      window.location.hash = feedId
    }
  }

  function handleHashChange() {
    const feedId = getFeedFromHash()
    if (feedId !== state.feed) {
      selectFeed(feedId)
    }
  }

  async function selectFeed(feedId) {
    if (!FEEDS[feedId]) return

    if (els.storyPanel.open) closeStoryPanel()
    if (state.feed !== feedId) window.scrollTo(0, 0)
    state.feed = feedId
    state.requestSeq += 1
    const seq = state.requestSeq
    state.loadingFeed = true
    state.loadingMore = false
    state.ids = []
    state.items = []
    state.renderedCount = 0
    state.selectedId = null
    state.lastUpdated = null

    updateNavigation()
    updateFeedHeader()
    updateLastUpdated()
    hideStatus()
    showSkeletons(els.storyList, 12)
    setListBusy(true)
    updateCounts(0)
    updateLoadMoreState()

    try {
      const ids = feedId === 'saved'
        ? [...state.savedIds].reverse()
        : await fetchJson(`${API_BASE}/${FEEDS[feedId].endpoint}.json`) || []

      if (seq !== state.requestSeq) return
      state.ids = ids
      await loadMoreStories(seq)
      if (seq !== state.requestSeq) return
      if (state.ids.length === 0) {
        state.loadingFeed = false
        renderStories()
      }
      state.lastUpdated = new Date()
      updateCounts(getVisibleItems().length)
      updateLastUpdated()
    } catch (error) {
      if (seq !== state.requestSeq) return
      showErrorState('Could not load this feed', 'The Hacker News API did not respond. Check your connection and try again.', true)
    } finally {
      if (seq === state.requestSeq) {
        state.loadingFeed = false
        setListBusy(false)
        updateLoadMoreState()
      }
    }
  }

  async function refreshFeed() {
    if (state.loadingFeed) return
    els.refreshButton.classList.add('is-spinning')
    await selectFeed(state.feed)
    els.refreshButton.classList.remove('is-spinning')
    showToast(state.feed === 'saved' ? 'Saved stories refreshed' : 'Feed refreshed')
  }

  async function loadMoreStories(seq = state.requestSeq) {
    if (state.loadingMore) return
    if (state.renderedCount >= state.ids.length) {
      updateLoadMoreState()
      return
    }

    state.loadingMore = true
    updateLoadMoreState()

    const start = state.renderedCount
    const batchIds = state.ids.slice(start, start + PAGE_SIZE)

    try {
      const batch = await Promise.all(batchIds.map((id) => fetchItem(id)))
      if (seq !== state.requestSeq) return

      const validItems = batch.filter(isDisplayableItem)
      state.items.push(...validItems)
      state.renderedCount += batchIds.length
      state.lastUpdated = new Date()
      renderStories()
      updateLastUpdated()
    } catch (error) {
      if (seq !== state.requestSeq) return
      if (state.items.length === 0) {
        showErrorState('Stories could not be loaded', 'The Hacker News API did not respond. Check your connection and try again.', true)
      } else {
        showStatus('Could not load the next batch of stories. Try again in a moment.')
      }
    } finally {
      if (seq === state.requestSeq) {
        state.loadingMore = false
        updateLoadMoreState()
      }
    }
  }

  async function fetchItem(id) {
    return fetchJson(`${API_BASE}/item/${id}.json`)
  }

  async function fetchJson(url) {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 12000)

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        cache: 'no-store'
      })

      if (!response.ok) {
        throw new Error(`Request failed with ${response.status}`)
      }

      return await response.json()
    } finally {
      window.clearTimeout(timeout)
    }
  }

  function isDisplayableItem(item) {
    return Boolean(item && !item.deleted && !item.dead && (item.title || item.text || item.url))
  }

  function renderStories() {
    const visibleItems = getVisibleItems()
    els.storyList.innerHTML = ''

    if (visibleItems.length === 0) {
      renderEmptyState()
    } else {
      const fragment = document.createDocumentFragment()
      visibleItems.forEach((item) => {
        const rank = state.items.findIndex((candidate) => candidate.id === item.id) + 1
        fragment.appendChild(createStoryCard(item, rank))
      })
      els.storyList.appendChild(fragment)
    }

    syncSelectedCard()
    syncSaveButtons()
    updateCounts(visibleItems.length)
    updateStatusForFilter(visibleItems.length)
    updateLoadMoreState()
    setListBusy(false)
  }

  function getVisibleItems() {
    const query = state.search.trim().toLowerCase()
    if (!query) return state.items

    return state.items.filter((item) => {
      const haystack = [
        item.title || '',
        item.by || '',
        item.url || '',
        getDomain(item.url),
        item.text ? stripHtml(item.text) : ''
      ].join(' ').toLowerCase()
      return haystack.includes(query)
    })
  }

  function createStoryCard(item, rank) {
    const card = document.createElement('article')
    card.className = 'story-card'
    card.dataset.id = String(item.id)
    card.tabIndex = 0
    card.setAttribute('aria-label', item.title || 'Untitled story')

    const rankElement = document.createElement('span')
    rankElement.className = 'story-rank'
    rankElement.textContent = String(rank).padStart(2, '0')

    const title = document.createElement('h2')
    title.className = 'story-title'
    if (item.url) {
      title.appendChild(storyLink(item))
    } else {
      title.textContent = item.title || 'Untitled'
    }

    const meta = document.createElement('div')
    meta.className = 'story-meta'
    appendMeta(meta, item)

    const score = document.createElement('span')
    score.className = 'score'
    if (Number.isFinite(item.score) && item.type !== 'job') {
      score.textContent = item.score
      score.title = `${item.score} points`
      score.setAttribute('aria-label', score.title)
    }

    const count = item.descendants || 0
    const comments = storyAction(item, 'comments', item.type === 'job' ? 'Details' : `Open ${count} comments`)
    comments.append(item.type === 'job' ? 'Info' : String(count))
    const save = storyAction(item, 'save', 'Save story')
    save.dataset.saveId = String(item.id)
    meta.appendChild(storyAction(item, 'copy', 'Copy story link'))

    card.append(rankElement, title, meta, score, comments, save)
    return card
  }

  function storyLink(item) {
    const link = document.createElement('a')
    link.href = getStoryUrl(item)
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = item.title || 'Untitled'
    return link
  }

  function storyAction(item, action, label) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.action = action
    button.dataset.id = String(item.id)
    button.setAttribute('aria-label', label)
    button.title = label
    button.innerHTML = icons[action]
    return button
  }

  function handleStoryListClick(event) {
    const actionButton = event.target.closest('[data-action]')
    if (actionButton) {
      event.stopPropagation()
      const id = Number(actionButton.dataset.id)
      const item = findLoadedItem(id)
      if (!item) return

      if (actionButton.dataset.action === 'comments') {
        openStoryPanel(id)
      } else if (actionButton.dataset.action === 'save') {
        toggleSaved(item)
      } else if (actionButton.dataset.action === 'copy') {
        copyStoryLink(item)
      }
      return
    }

    if (event.target.closest('a')) return

    const card = event.target.closest('.story-card')
    if (!card) return
    const id = Number(card.dataset.id)
    openStoryPanel(id)
  }

  function handleStoryListKeydown(event) {
    const card = event.target.closest('.story-card')
    if (!card) return

    if (event.target === card && event.key === 'Enter') {
      event.preventDefault()
      openStoryPanel(Number(card.dataset.id))
    }
  }

  function renderEmptyState() {
    const empty = document.createElement('div')
    empty.className = 'empty-state'

    const title = document.createElement('h2')
    const copy = document.createElement('p')

    if (state.loadingFeed || state.loadingMore) {
      title.textContent = 'Loading stories…'
      copy.textContent = 'Fetching the latest items from Hacker News.'
    } else if (state.search) {
      title.textContent = 'No matching stories'
      copy.textContent = 'This filter searches only the stories already loaded. Load more stories or clear the filter.'
    } else if (state.feed === 'saved') {
      title.textContent = 'No saved stories yet'
      copy.textContent = 'Use the bookmark next to a story to save it here.'
    } else {
      title.textContent = 'No stories to show'
      copy.textContent = 'This feed is empty right now. Try refreshing in a moment.'
    }

    empty.append(title, copy)
    els.storyList.appendChild(empty)
  }

  function showErrorState(titleText, bodyText, canRetry) {
    const error = document.createElement('div')
    error.className = 'error-state'

    const title = document.createElement('h2')
    title.textContent = titleText
    const copy = document.createElement('p')
    copy.textContent = bodyText
    error.append(title, copy)

    if (canRetry) {
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.className = 'secondary-button'
      retry.textContent = 'Try again'
      retry.addEventListener('click', () => selectFeed(state.feed))
      error.appendChild(retry)
    }

    els.storyList.innerHTML = ''
    els.storyList.appendChild(error)
    updateCounts(0)
  }

  function showSkeletons(container, count) {
    const card = document.createElement('div')
    card.className = 'skeleton-card'
    card.setAttribute('aria-hidden', 'true')
    card.innerHTML = [
      '<span class="skeleton-line"></span>',
      '<span>',
      '<span class="skeleton-line title"></span>',
      '<span class="skeleton-line meta"></span>',
      container === els.storyList ? '<span class="skeleton-line actions"></span>' : '',
      '</span>'
    ].join('')

    container.replaceChildren(...Array.from({ length: count }, () => card.cloneNode(true)))
  }

  function updateNavigation() {
    els.navItems.forEach((button) => {
      const active = button.dataset.feed === state.feed
      button.classList.toggle('is-active', active)
      if (active) {
        button.setAttribute('aria-current', 'page')
      } else {
        button.removeAttribute('aria-current')
      }
    })
  }

  function updateFeedHeader() {
    const feed = FEEDS[state.feed]
    els.feedTitle.textContent = feed.label
    document.title = `${feed.label} | Hacker News`
  }

  function updateCounts(visibleCount) {
    const total = state.feed === 'saved' ? state.savedIds.length : state.ids.length
    if (state.search) {
      els.visibleCount.textContent = `${visibleCount} shown · ${state.items.length} loaded`
    } else if (total > 0) {
      els.visibleCount.textContent = `${state.items.length} of ${total} stories`
    } else {
      els.visibleCount.textContent = '0 stories'
    }
  }

  function updateLastUpdated() {
    if (!state.lastUpdated) {
      els.lastUpdated.textContent = 'Not loaded yet'
      return
    }

    els.lastUpdated.textContent = `Updated ${state.lastUpdated.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit'
    })}`
  }

  function updateLoadMoreState() {
    const hasMore = state.renderedCount < state.ids.length
    els.sentinel.hidden = !hasMore
    els.loadMoreButton.disabled = state.loadingMore || state.loadingFeed

    if (state.loadingMore) {
      els.loadMoreButton.textContent = 'Loading…'
    } else if (state.search) {
      els.loadMoreButton.textContent = 'Load more to filter'
    } else {
      els.loadMoreButton.textContent = 'Load more stories'
    }
  }

  function updateStatusForFilter(visibleCount) {
    if (!state.search) {
      hideStatus()
      return
    }

    const noun = visibleCount === 1 ? 'story' : 'stories'
    showStatus(`Filtering ${visibleCount} ${noun} from ${state.items.length} loaded. Load more stories to widen the filter.`)
  }

  function showStatus(message) {
    els.statusBanner.textContent = message
    els.statusBanner.hidden = false
  }

  function hideStatus() {
    els.statusBanner.hidden = true
    els.statusBanner.textContent = ''
  }

  function setListBusy(isBusy) {
    els.storyList.setAttribute('aria-busy', String(isBusy))
  }

  function findLoadedItem(id) {
    return state.items.find((item) => item.id === id)
  }

  function selectStory(id, shouldScroll = false) {
    state.selectedId = id
    syncSelectedCard(shouldScroll)
  }

  function syncSelectedCard(shouldScroll = false) {
    els.storyList.querySelectorAll('.story-card').forEach((card) => {
      card.classList.toggle('is-selected', Number(card.dataset.id) === state.selectedId)
    })

    if (shouldScroll && state.selectedId) {
      const selected = els.storyList.querySelector('.story-card.is-selected')
      if (selected) {
        selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
    }
  }

  async function openStoryPanel(id) {
    state.panelSeq += 1
    const seq = state.panelSeq
    const cached = findLoadedItem(id)

    selectStory(id)
    els.panelBack.textContent = FEEDS[state.feed].label
    els.storyPanel.appendChild(els.toast)
    els.storyPanel.showModal()
    els.storyPanel.scrollTop = 0
    populatePanelLoading(cached)

    try {
      const item = cached || await fetchItem(id)
      if (seq !== state.panelSeq || !item) return
      populatePanel(item)
      await loadPanelComments(item, seq)
    } catch (error) {
      if (seq !== state.panelSeq) return
      els.commentsList.innerHTML = ''
      const errorElement = document.createElement('div')
      errorElement.className = 'empty-state'
      const title = document.createElement('h2')
      title.textContent = 'Could not load this story'
      const copy = document.createElement('p')
      copy.textContent = 'The Hacker News API did not respond. Try again in a moment.'
      errorElement.append(title, copy)
      els.commentsList.appendChild(errorElement)
    }
  }

  function closeStoryPanel() {
    els.storyPanel.close()
  }

  function populatePanelLoading(item) {
    els.panelTitle.textContent = item?.title || 'Loading story…'
    els.panelMeta.replaceChildren()
    els.panelText.hidden = true
    els.panelCopy.disabled = true
    els.panelSave.disabled = true
    els.panelHN.hidden = true
    els.commentCount.textContent = ''
    showSkeletons(els.commentsList, 3)
  }

  function populatePanel(item) {
    els.panelTitle.replaceChildren(item.url ? storyLink(item) : item.title || 'Untitled')
    appendMeta(els.panelMeta, item, true)
    els.panelHN.href = HN_ITEM_BASE + item.id
    els.panelHN.hidden = false
    els.panelCopy.disabled = false
    els.panelCopy.onclick = () => copyStoryLink(item)

    if (item.text) {
      els.panelText.innerHTML = ''
      els.panelText.appendChild(sanitizeHtml(item.text))
      els.panelText.hidden = false
    } else {
      els.panelText.hidden = true
      els.panelText.textContent = ''
    }

    els.commentCount.textContent = String(item.descendants || 0)
    els.panelSave.disabled = false
    syncPanelSaveButton(item.id)
    els.panelSave.onclick = () => toggleSaved(item)
  }

  async function loadPanelComments(item, seq) {
    els.commentsList.innerHTML = ''

    if (!item.kids || item.kids.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'empty-state'
      const title = document.createElement('h2')
      title.textContent = item.type === 'job' ? 'No discussion for jobs' : 'No comments yet'
      const copy = document.createElement('p')
      copy.textContent = item.type === 'job'
        ? 'Open the posting to read the full details on its original site.'
        : 'Be the first to read the discussion when it starts on Hacker News.'
      empty.append(title, copy)
      els.commentsList.appendChild(empty)
      return
    }

    const loadNext = createCommentBatchLoader(item.kids, els.commentsList, 0, seq, TOP_COMMENT_BATCH)
    await loadNext()
  }

  function createCommentBatchLoader(ids, container, depth, seq, batchSize) {
    let start = 0

    return async function loadNextBatch() {
      container.querySelectorAll(':scope > [data-comment-loading], :scope > [data-comment-more]').forEach((element) => element.remove())

      const loading = document.createElement('div')
      loading.className = 'empty-state'
      loading.dataset.commentLoading = 'true'
      const loadingText = document.createElement('p')
      loadingText.textContent = 'Loading comments…'
      loading.appendChild(loadingText)
      container.appendChild(loading)

      const slice = ids.slice(start, start + batchSize)

      try {
        const comments = await Promise.all(slice.map((id) => fetchItem(id)))
        if (seq !== state.panelSeq) return
        loading.remove()

        comments.filter((comment) => comment && !comment.dead).forEach((comment) => {
          container.appendChild(createCommentElement(comment, depth, seq))
        })

        start += slice.length

        if (start < ids.length) {
          const remaining = ids.length - start
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'action-button load-replies'
          button.dataset.commentMore = 'true'
          button.textContent = depth === 0
            ? `Load ${Math.min(batchSize, remaining)} more comments`
            : `Load ${Math.min(batchSize, remaining)} more replies`
          button.addEventListener('click', () => {
            void loadNextBatch()
          })
          container.appendChild(button)
        }
      } catch (error) {
        if (seq !== state.panelSeq) return
        loading.remove()
        const errorElement = document.createElement('p')
        errorElement.className = 'status-banner'
        errorElement.textContent = 'Could not load comments right now.'
        container.appendChild(errorElement)
      }
    }
  }

  function createCommentElement(comment, depth, seq) {
    const wrapper = document.createElement('article')
    wrapper.className = `comment depth-${Math.min(depth, 5)}`

    const meta = document.createElement('div')
    meta.className = 'comment-meta'

    const author = document.createElement('strong')
    author.textContent = comment.deleted ? 'deleted' : comment.by || 'unknown'
    const age = document.createElement('span')
    age.textContent = formatAge(comment.time)
    const collapse = document.createElement('button')
    collapse.type = 'button'
    collapse.setAttribute('aria-expanded', 'true')
    collapse.setAttribute('aria-label', 'Collapse thread')
    collapse.textContent = '[−]'
    collapse.addEventListener('click', () => {
      const collapsed = wrapper.classList.toggle('collapsed')
      collapse.setAttribute('aria-expanded', String(!collapsed))
      collapse.setAttribute('aria-label', collapsed ? 'Expand thread' : 'Collapse thread')
      collapse.textContent = collapsed ? '[+]' : '[−]'
    })
    meta.append(author, age, collapse)

    const body = document.createElement('div')
    body.className = 'comment-body'

    if (comment.deleted) {
      body.textContent = 'This comment was deleted.'
      body.style.color = 'var(--text-faint)'
    } else if (comment.text) {
      body.appendChild(sanitizeHtml(comment.text))
    } else {
      body.textContent = 'No comment text.'
      body.style.color = 'var(--text-faint)'
    }

    wrapper.append(meta, body)

    if (!comment.deleted && comment.kids && comment.kids.length > 0) {
      const children = document.createElement('div')
      children.className = 'comment-children'
      const loadNext = createCommentBatchLoader(comment.kids, children, depth + 1, seq, REPLY_BATCH)
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'action-button load-replies'
      button.dataset.commentMore = 'true'
      button.textContent = `+ ${comment.kids.length} ${comment.kids.length === 1 ? 'reply' : 'replies'}`
      button.addEventListener('click', () => {
        void loadNext()
      })
      children.appendChild(button)
      wrapper.appendChild(children)
    }

    return wrapper
  }

  function sanitizeHtml(html) {
    const template = document.createElement('template')
    template.innerHTML = html
    const clean = sanitizeChildren(template.content)
    convertQuoteParagraphs(clean)
    return clean
  }

  function convertQuoteParagraphs(fragment) {
    fragment.querySelectorAll('p').forEach((paragraph) => {
      if (!stripLeadingQuoteMarker(paragraph)) return

      const quote = document.createElement('blockquote')
      while (paragraph.firstChild) quote.appendChild(paragraph.firstChild)
      paragraph.replaceWith(quote)
    })
  }

  function stripLeadingQuoteMarker(element) {
    const textNode = findFirstTextNode(element)
    if (!textNode) return false

    const text = textNode.textContent || ''
    const match = text.match(/^[\s\u00a0]*>+[ \t\u00a0]?/)
    if (!match) return false

    textNode.textContent = text.slice(match[0].length)
    if (!textNode.textContent) textNode.remove()
    return true
  }

  function findFirstTextNode(element) {
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child.textContent || '').trim()) return child
        continue
      }

      if (child.nodeType !== Node.ELEMENT_NODE) return null

      const tag = child.tagName.toLowerCase()
      if (!['a', 'i', 'em', 'b', 'strong', 'code'].includes(tag)) return null

      const nested = findFirstTextNode(child)
      if (nested) return nested
    }

    return null
  }

  function sanitizeChildren(sourceNode) {
    const fragment = document.createDocumentFragment()
    Array.from(sourceNode.childNodes).forEach((child) => {
      const clean = sanitizeNode(child)
      if (clean) fragment.appendChild(clean)
    })
    return fragment
  }

  function sanitizeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || '')
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null
    }

    const tag = node.tagName.toLowerCase()
    const allowedTags = new Set(['p', 'a', 'i', 'em', 'b', 'strong', 'pre', 'code', 'ul', 'ol', 'li', 'blockquote', 'br'])

    if (!allowedTags.has(tag)) {
      return sanitizeChildren(node)
    }

    if (tag === 'br') {
      return document.createElement('br')
    }

    const cleanElement = document.createElement(tag)

    if (tag === 'a') {
      const href = node.getAttribute('href') || ''
      if (/^(https?:|mailto:)/i.test(href)) {
        cleanElement.setAttribute('href', href)
        cleanElement.setAttribute('target', '_blank')
        cleanElement.setAttribute('rel', 'noopener noreferrer')
      } else {
        cleanElement.removeAttribute('href')
      }
    }

    cleanElement.appendChild(sanitizeChildren(node))
    return cleanElement
  }

  function toggleSaved(item) {
    const id = item.id
    const alreadySaved = isSaved(id)

    if (alreadySaved) {
      state.savedIds = state.savedIds.filter((savedId) => savedId !== id)
      showToast('Removed from saved stories')
    } else {
      state.savedIds.push(id)
      showToast('Saved for later')
    }

    persistSavedIds()
    updateSavedCount()

    if (state.feed === 'saved') {
      if (alreadySaved) {
        const removedIndex = state.ids.indexOf(id)
        state.ids = [...state.savedIds].reverse()
        state.items = state.items.filter((candidate) => candidate.id !== id)
        if (removedIndex > -1 && removedIndex < state.renderedCount) {
          state.renderedCount -= 1
        }
      } else {
        state.ids = [...state.savedIds].reverse()
        if (!state.items.some((candidate) => candidate.id === id)) {
          state.items.unshift(item)
        }
        state.renderedCount = Math.min(state.ids.length, state.renderedCount + 1)
      }
    }

    renderStories()
    syncPanelSaveButton(id)
  }

  function isSaved(id) {
    return state.savedIds.includes(id)
  }

  function loadSavedIds() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SAVED_STORAGE_KEY) || '[]')
      if (!Array.isArray(parsed)) return []
      return parsed.filter((id) => Number.isInteger(id))
    } catch (error) {
      return []
    }
  }

  function persistSavedIds() {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(state.savedIds))
    } catch (error) {
      showToast('Saved stories could not be persisted on this device')
    }
  }

  function updateSavedCount() {
    els.savedCount.hidden = !state.savedIds.length
    els.savedCount.textContent = String(state.savedIds.length)
  }

  function syncSaveButtons() {
    els.storyList.querySelectorAll('[data-save-id]').forEach((button) => {
      const id = Number(button.dataset.saveId)
      const saved = isSaved(id)
      button.setAttribute('aria-pressed', String(saved))
      button.setAttribute('aria-label', saved ? 'Remove story from saved items' : 'Save story for later')
      button.title = button.getAttribute('aria-label')
    })
  }

  function syncPanelSaveButton(id) {
    if (!id) return
    const saved = isSaved(id)
    els.panelSave.textContent = saved ? 'Saved' : 'Save'
    els.panelSave.setAttribute('aria-pressed', String(saved))
  }

  async function copyStoryLink(item) {
    const url = getStoryUrl(item)

    try {
      await navigator.clipboard.writeText(url)
      showToast('Story link copied')
    } catch (error) {
      window.prompt('Copy this link', url)
    }
  }

  function getStoryUrl(item) {
    return item.url || `${HN_ITEM_BASE}${item.id}`
  }

  function appendMeta(container, item, detail = false) {
    const domain = getDomain(item.url)
    const parts = [
      ['domain', domain],
      ['points', detail && Number.isFinite(item.score) && item.type !== 'job' && `${item.score} points`],
      ['author', item.by],
      ['age', item.time && formatAge(item.time, !detail)]
    ]
    for (const [name, text] of parts) {
      if (!text) continue
      const span = document.createElement('span')
      span.className = name
      span.textContent = text
      span.title = name === 'age' ? new Date(item.time * 1000).toLocaleString() : text
      container.appendChild(span)
    }
  }

  function getDomain(url) {
    if (!url) return ''
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch (error) {
      return ''
    }
  }

  function formatAge(timestamp, short = false) {
    if (!timestamp) return 'unknown time'
    const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp)
    const units = [
      ['year', 31536000],
      ['month', 2592000],
      ['day', 86400],
      ['hour', 3600],
      ['minute', 60]
    ]

    for (const [label, size] of units) {
      const value = Math.floor(seconds / size)
      if (value >= 1) {
        if (short) return `${value}${label === 'month' ? 'mo' : label[0]}`
        return `${value} ${label}${value === 1 ? '' : 's'} ago`
      }
    }

    return 'just now'
  }

  function stripHtml(html) {
    const template = document.createElement('template')
    template.innerHTML = html
    return template.content.textContent || ''
  }

  function clearSearch() {
    els.searchInput.value = ''
    els.clearSearch.hidden = true
    state.search = ''
    renderStories()
    els.searchInput.focus()
  }

  function toggleTheme() {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = nextTheme
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme)
    } catch (error) {}
    updateThemeColor()
  }

  function updateThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    meta.setAttribute('content', document.documentElement.dataset.theme === 'dark' ? '#131313' : '#faf9f6')
  }

  function handleGlobalKeydown(event) {
    if (els.shortcutDialog.open || els.storyPanel.open || event.ctrlKey || event.metaKey || event.altKey) return

    const target = event.target
    const isTyping = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable
    if (isTyping) return

    if (event.key === '/') {
      event.preventDefault()
      els.searchInput.focus()
      return
    }

    if (event.key === '?') {
      event.preventDefault()
      els.shortcutDialog.showModal()
      return
    }

    const key = event.key.toLowerCase()

    if (key === 'j' || key === 'k') {
      event.preventDefault()
      moveSelection(key === 'j' ? 1 : -1)
    } else if (key === 'o') {
      event.preventDefault()
      openSelectedStory()
    } else if (key === 'c') {
      event.preventDefault()
      if (state.selectedId) openStoryPanel(state.selectedId)
    } else if (key === 's') {
      event.preventDefault()
      const item = findLoadedItem(state.selectedId)
      if (item) toggleSaved(item)
    } else if (key === 'r') {
      event.preventDefault()
      refreshFeed()
    }
  }

  function moveSelection(delta) {
    const cards = Array.from(els.storyList.querySelectorAll('.story-card'))
    if (cards.length === 0) return

    const currentIndex = cards.findIndex((card) => Number(card.dataset.id) === state.selectedId)
    const nextIndex = currentIndex === -1
      ? (delta > 0 ? 0 : cards.length - 1)
      : Math.max(0, Math.min(cards.length - 1, currentIndex + delta))

    const nextCard = cards[nextIndex]
    selectStory(Number(nextCard.dataset.id), true)
    nextCard.focus({ preventScroll: true })
  }

  function openSelectedStory() {
    const item = findLoadedItem(state.selectedId)
    if (!item) return
    window.open(getStoryUrl(item), '_blank', 'noopener,noreferrer')
  }

  let toastTimer = null
  function showToast(message) {
    window.clearTimeout(toastTimer)
    els.toast.textContent = message
    els.toast.classList.add('is-visible')
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible')
    }, 2200)
  }
})()
