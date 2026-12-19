import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ReleaseHistory from './ReleaseHistory'
import type { ReleaseHistoryEntry } from '../../types/release'

function entry(partial: Partial<ReleaseHistoryEntry> & { id: string }): ReleaseHistoryEntry {
  return {
    tag: `tag-${partial.id}`,
    name: `Release ${partial.id}`,
    url: 'https://github.com/VeltisMC/Veltis/releases/tag/x',
    publishedAt: '2026-10-10T12:00:00Z',
    prerelease: false,
    description: '',
    assets: [],
    manifestState: 'unavailable',
    ...partial,
  }
}

describe('ReleaseHistory', () => {
  it('renders nothing when there is no history', () => {
    const { container } = render(<ReleaseHistory entries={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows unknown facts as unavailable instead of guessing them', () => {
    render(
      <ReleaseHistory
        entries={[
          entry({
            id: 'junk',
            name: 'resource-test',
            tag: 'resource-test',
            publishedAt: '',
            description: '',
          }),
        ]}
      />,
    )
    // The name and the tag both show the raw GitHub tag text.
    expect(screen.getAllByText('resource-test').length).toBeGreaterThan(0)
    expect(screen.getByText('Channel unavailable')).toBeInTheDocument()
    expect(screen.getByText('Date unavailable')).toBeInTheDocument()
    expect(
      screen.getByText('No release notes were published for this release.'),
    ).toBeInTheDocument()
    // Nothing invented: no Minecraft version chip, no commit.
    expect(screen.queryByText(/MC /)).toBeNull()
    expect(screen.queryByText(/commit /)).toBeNull()
  })

  it('shows the facts a release does state, as plain text', () => {
    render(
      <ReleaseHistory
        entries={[
          entry({
            id: 'rich',
            channel: 'pre-alpha',
            minecraftVersion: '26.4.1',
            commitShort: '70bcb7d',
            description: '# Heading\n- First change\nSecond line',
          }),
        ]}
      />,
    )
    expect(screen.getByText('Pre-alpha')).toBeInTheDocument()
    expect(screen.getByText('MC 26.4.1')).toBeInTheDocument()
    expect(screen.getByText('commit 70bcb7d')).toBeInTheDocument()
    expect(screen.getByText('First change')).toBeInTheDocument()
    // The heading marker and the raw marker characters are not rendered.
    expect(screen.queryByText('# Heading')).toBeNull()
    expect(screen.queryByText('- First change')).toBeNull()
  })

  it('paginates with an explicit load-more control', () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      entry({ id: String(index), publishedAt: `2026-10-${String(index + 1).padStart(2, '0')}T12:00:00Z` }),
    )
    render(<ReleaseHistory entries={entries} />)
    expect(screen.getByText('Release History (12 total)')).toBeInTheDocument()
    expect(screen.getByText('Showing 10')).toBeInTheDocument()
    expect(screen.getByText('Release 0')).toBeInTheDocument()
    expect(screen.queryByText('Release 11')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Load Older Releases/i }))
    expect(screen.getByText('Showing 12')).toBeInTheDocument()
    expect(screen.getByText('Release 11')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Load Older Releases/i })).toBeNull()
  })
})
