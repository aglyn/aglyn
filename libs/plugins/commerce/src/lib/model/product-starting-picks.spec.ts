/*==========================================
 * Choices picked to start (AGL-4335): the product page opens with them.
 *==========================================*/
import { modifierGroupsProblem, startingModifierPicks, type ProductModifierGroup } from './product-modifiers'

const toggle = (id: string, picked: boolean): ProductModifierGroup => ({
  id,
  name: id,
  min: 0,
  max: 1,
  online: true,
  options: [{ id: `${id}-yes`, name: 'Yes', priceCents: 0, ...(picked ? { startsPicked: true } : {}) }],
})

describe('choices picked to start', () => {
  it('opens with the marked choices picked', () => {
    expect(startingModifierPicks([toggle('name', true), toggle('front', false)])).toEqual([
      { groupId: 'name', optionId: 'name-yes' },
    ])
  })

  it('leaves out a pick in a group those picks do not offer', () => {
    const color: ProductModifierGroup = {
      ...toggle('color', true),
      showWhen: { groupId: 'front', optionIds: ['front-yes'] },
    }
    expect(startingModifierPicks([toggle('front', false), color])).toEqual([])
    expect(startingModifierPicks([toggle('front', true), color])).toEqual([
      { groupId: 'front', optionId: 'front-yes' },
      { groupId: 'color', optionId: 'color-yes' },
    ])
  })

  it('never picks a write-in, and has nothing for no groups', () => {
    const writeIn: ProductModifierGroup = { ...toggle('notes', true), kind: 'text' }
    expect(startingModifierPicks([writeIn])).toEqual([])
    expect(startingModifierPicks(undefined)).toEqual([])
  })

  it('refuses more picked to start than the group allows, and a write-in picked to start', () => {
    const two: ProductModifierGroup = {
      id: 'size',
      name: 'Size',
      min: 1,
      max: 1,
      options: [
        { id: 's', name: 'S', priceCents: 0, startsPicked: true },
        { id: 'm', name: 'M', priceCents: 0, startsPicked: true },
      ],
    }
    expect(modifierGroupsProblem([two])).toMatch(/pick no more than that to start/)
    expect(modifierGroupsProblem([{ ...toggle('notes', true), kind: 'text' }])).toMatch(/write-in/)
    expect(modifierGroupsProblem([toggle('name', true)])).toBeNull()
  })
})
