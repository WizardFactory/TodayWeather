import Testing
import TWDomain

struct FoldDivisionTests {
    @Test("FD-01, FD-02 flatOrAbsentCreaseKeepsContent") func flatOrAbsentCreaseKeepsContent() {
        let closed = FoldDivision.undivided(0...386)
        #expect(closed.menuPlacement == .single(16...370))
        #expect(closed.popupBounds(preferredWidth: 250) == 68...318)
        let flat = FoldDivision.undivided(0...933)
        #expect(flat.menuPlacement == .single(166.5...766.5))
        #expect(flat.popupBounds(preferredWidth: 250) == 341.5...591.5)
        #expect(flat.titleBand(leadingReserved: 48) == nil)
        #expect(FoldDivision.resolve(content: 0...386, crease: nil, separating: false) == .undivided(0...386))
        #expect(FoldDivision.resolve(content: 0...933, crease: 466.5...466.5, separating: false) == .undivided(0...933))
    }

    @Test("FD-03 windowEdgeTrimsOnlyOverlappingContent") func windowEdgeTrimsOnlyOverlappingContent() {
        #expect(FoldDivision.resolve(content: 0...871, crease: 890...900, separating: true) == .undivided(0...871))
        #expect(FoldDivision.resolve(content: 0...871, crease: 865...880, separating: true) == .undivided(0...864.5))
        #expect(FoldDivision.resolve(content: 0...460, crease: 466.5...466.5, separating: true) == .undivided(0...458.5))
        #expect(FoldDivision.resolve(content: 0...460, crease: 466.5...466.5, separating: false) == .undivided(0...460))
        #expect(FoldDivision.resolve(content: 20...400, crease: 0...28, separating: true) == .undivided(28...400))
        #expect(FoldDivision.resolve(content: 20...40, crease: 10...50, separating: true) == .undivided(40...40))
    }

    @Test("FD-04 through FD-07 separatingCreaseUsesSystemWidthOrMinimumClearance") func separatingCreaseUsesSystemWidthOrMinimumClearance() {
        let fold8 = FoldDivision.divided(before: 0...458.5, after: 474.5...933)
        #expect(FoldDivision.resolve(content: 0...933, crease: 466.5...466.5, separating: true) == fold8)
        #expect(FoldDivision.resolve(content: 0...933, crease: 463.5...469.5, separating: true) == fold8)
        #expect(FoldDivision.resolve(content: 0...871, crease: 460...491, separating: true)
                == .divided(before: 0...460, after: 491...871))
        #expect(FoldDivision.resolve(content: 24...877, crease: 466.5...466.5, separating: true)
                == .divided(before: 24...458.5, after: 474.5...877))
    }
}

extension FoldDivisionTests {
    @Test("FD-08 through FD-13 menuAndBannerRespectBothPanes") func menuAndBannerRespectBothPanes() {
        let fold8 = FoldDivision.divided(before: 0...458.5, after: 474.5...933)
        let duo = FoldDivision.divided(before: 0...460, after: 491...871)
        #expect(fold8.menuPlacement == .split(162.5...458.5, 474.5...770.5))
        #expect(duo.menuPlacement == .split(164...460, 491...787))
        #expect(fold8.bannerBounds(width: fold8.bannerWidth()) == 490.75...916.75)
        #expect(duo.bannerBounds(width: duo.bannerWidth()) == 507...855)
        #expect(fold8.menuGroupWidth == 296)
        #expect(duo.menuGroupWidth == 296)
        #expect(fold8.bannerWidth() == 426)
        #expect(duo.bannerWidth() == 348)
        #expect(duo.bannerWidth(omitOnFold: true) == 0)
        #expect(FoldDivision.undivided(0...386).bannerWidth() == 354)
        #expect(FoldDivision.divided(before: 0...344, after: 360...700).bannerWidth() == 0)
        let narrow = FoldDivision.divided(before: 0...400, after: 416...506)
        #expect(narrow.menuPlacement == .single(16...384))
        #expect(narrow.menuGroupWidth == nil)
        #expect(narrow.preferredPane(required: .infinity) == 0...400)
        #expect(FoldDivision.divided(before: 0...400, after: 416...522).menuGroupWidth == 106)
    }

    @Test("FD-14, FD-15 popupChoosesTheLastPaneWhenItFitsOrTies") func popupChoosesTheLastPaneWhenItFitsOrTies() {
        let duo = FoldDivision.divided(before: 0...460, after: 491...871)
        #expect(duo.popupBounds(preferredWidth: 250) == 556...806)
        #expect(duo.popupBounds(preferredWidth: 300, widthFraction: 0.9) == 531...831)
        #expect(FoldDivision.divided(before: 0...450, after: 466...666).popupBounds(preferredWidth: 250) == 100...350)
        #expect(FoldDivision.divided(before: 0...220, after: 236...456).popupBounds(preferredWidth: 250) == 252...440)
        #expect(FoldDivision.divided(before: 24...458.5, after: 474.5...877).popupVerticalBounds == 486.5...865)
        #expect(FoldDivision.divided(before: 0...400, after: 416...596).popupVerticalBounds == 12...388)
        #expect(FoldDivision.divided(before: 0...180, after: 196...376).popupVerticalBounds == 208...364)
        #expect(duo.preferredPane(required: 282) == 491...871)
        #expect(duo.preferredPane(required: 332) == 491...871)
        #expect(FoldDivision.divided(before: 0...450, after: 466...666).preferredPane(required: 282) == 0...450)
        #expect(FoldDivision.divided(before: 0...220, after: 236...456).preferredPane(required: 282) == 236...456)
        #expect(FoldDivision.divided(before: 24...458.5, after: 474.5...877).preferredPane(required: 200) == 474.5...877)
        #expect(FoldDivision.divided(before: 0...400, after: 416...596).preferredPane(required: 200) == 0...400)
        #expect(FoldDivision.divided(before: 0...180, after: 196...376).preferredPane(required: 200) == 196...376)
    }

    @Test("FD-16 mirroredPhysicalCreaseGivesLogicalTitleBand") func mirroredPhysicalCreaseGivesLogicalTitleBand() {
        let crease = FoldDivision.normalizeHorizontal(408, 408, windowWidth: 506, isRTL: true)
        #expect(crease == 98...98)
        let layout = FoldDivision.resolve(content: 0...506, crease: crease, separating: true)
        #expect(layout == .divided(before: 0...90, after: 106...506))
        #expect(layout.titleBand(leadingReserved: 48) == 48...82)
        #expect(FoldDivision.divided(before: 0...458.5, after: 474.5...933).titleBand(leadingReserved: 48) == 48...450.5)
        #expect(FoldDivision.divided(before: 0...460, after: 491...871).titleBand(leadingReserved: 48) == 48...452)
    }

    @Test("FD-13 paneBannerKeepsTheExistingViewportGate") func paneBannerKeepsTheExistingViewportGate() {
        for height in [567.0, 568.0] {
            let window = WindowSize(width: 951, height: height, topInset: 24, bottomInset: 56, sideInsets: 80)
            let plan = BottomArea.plan(window, menuBlock: 72, bannerHeight: { _ in 56 }, wanted: true,
                                       hidden: false, candidateWidth: 348)
            #expect(plan.slot == (height == 568 ? Strip(width: 348, height: 56) : nil))
        }
    }
}
