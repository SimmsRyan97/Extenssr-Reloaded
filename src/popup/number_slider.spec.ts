import { parseSliderValue } from './number_slider'

describe('numeric slider input', () => {
    it('clamps and rounds entered values to the slider range and step', () => {
        expect(parseSliderValue('2.7', 0.1, 10, 0.1)).toBe(2.7)
        expect(parseSliderValue('0.15', 0.1, 10, 0.1)).toBe(0.2)
        expect(parseSliderValue('-2', 0.1, 10, 0.1)).toBe(0.1)
        expect(parseSliderValue('99', 0.1, 10, 0.1)).toBe(10)
        expect(parseSliderValue('42.6', 10, 100, 1)).toBe(43)
    })

    it('rejects empty or non-finite input', () => {
        expect(parseSliderValue('', 0, 5, 0.1)).toBeNull()
        expect(parseSliderValue('Infinity', 0, 5, 0.1)).toBeNull()
    })
})
