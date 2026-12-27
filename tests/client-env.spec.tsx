// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

describe('client test environment', () => {
  it('renders React components under jsdom', () => {
    render(<div role="status">ready</div>)
    expect(screen.getByRole('status').textContent).toBe('ready')
  })
})
