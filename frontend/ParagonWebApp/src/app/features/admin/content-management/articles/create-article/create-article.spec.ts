import { CommonModule } from '@angular/common';
import { Directive, forwardRef, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ControlValueAccessor, NG_VALUE_ACCESSOR, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { vi } from 'vitest';
import { CreateArticleComponent } from './create-article';
import { EditorialSuggestions } from './editorial-suggestions';
import { ArticleService } from '../../../../../core/services/article.service';
import { EditorialBoardService } from '../../../../../core/services/editorial-board.service';
import { SocketService } from '../../../../../core/services/socket.service';
import { SidebarService } from '../../../../../core/services/sidebar.service';
import { GlobalSettingsService } from '../../../../../core/services/global-settings.service';
import { Article } from '../../../../../models/article.model';

@Directive({ selector: 'app-rich-text-editor', standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => StubArticleEditor), multi: true }] })
class StubArticleEditor implements ControlValueAccessor {
  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

const writer = { staffId: 'writer-id', name: 'Campus Writer', position: 'Writer' };
const photographer = { staffId: 'photo-id', name: 'Staff Photographer', position: 'Photographer' };
const board = { sections: [{ members: [writer, photographer] }] };
const base = { id: 'story-id', title: 'Campus Story', slug: 'campus-story', excerpt: 'Introduction',
  content: '<p>Body</p>', image: '', author: writer.name, photoby: '', graphicby: '', illusrationby: '',
  category: 'News', tags: ['campus'], status: 'Draft', featured: false, views: 0, createdAt: new Date(),
  credits: [{ staffId: writer.staffId, creditedName: writer.name, creditType: 'author' }] } satisfies Article;

describe('CreateArticleComponent', () => {
  let fixture: ComponentFixture<CreateArticleComponent>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let suggestExcerpt: ReturnType<typeof vi.fn>;
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { fixture?.destroy(); TestBed.resetTestingModule(); localStorage.clear(); vi.useRealTimers(); });

  async function setup(article?: Article, catalog: string[] = []) {
    const params = convertToParamMap(article ? { slug: article.slug } : {});
    create = vi.fn(() => of(base)); update = vi.fn(() => of(base));
    suggestExcerpt = vi.fn(() => of({ excerpt: 'Suggested summary.' }));
    TestBed.configureTestingModule({ imports: [CreateArticleComponent], providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: params } } },
      { provide: ArticleService, useValue: { isSlugTaken: () => of(false), createArticle: create,
        updateArticle: update, getEditorBySlug: () => of(article), publishArticle: () => of(base),
        getTags: () => of(catalog), suggestExcerpt } },
      { provide: EditorialBoardService, useValue: { board$: new BehaviorSubject(board), loadAdminActiveBoard: () => of(board) } },
      { provide: SocketService, useValue: { onEditorialBoardUpdated: vi.fn() } },
      { provide: SidebarService, useValue: { sidebarOpen$: of(false) } },
      { provide: GlobalSettingsService, useValue: { settings: signal(null) } },
    ] });
    // Keep the real form template and credit controls; unrelated editors and
    // media pickers do not need HTTP or upload setup in these regression tests.
    TestBed.overrideComponent(CreateArticleComponent, { set: {
      imports: [CommonModule, ReactiveFormsModule, StubArticleEditor, EditorialSuggestions], schemas: [NO_ERRORS_SCHEMA],
    } });
    fixture = TestBed.createComponent(CreateArticleComponent);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.componentInstance;
  }
  function type(name: string) {
    const input = fixture.nativeElement.querySelector('#photo-credit-input') as HTMLInputElement;
    input.focus(); input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges();
    return input;
  }
  async function prepareSave(tags: string[]) {
    fixture.componentInstance.form.patchValue({ ...base, tags });
    fixture.componentInstance.onCreditFocus('author');
    fixture.componentInstance.selectCredit(writer);
    await fixture.whenStable();
  }
  async function save() {
    await prepareSave(['campus']);
    fixture.componentInstance.onConfirmSave();
  }

  it('keeps classification suggestions off draft articles', async () => {
    await setup(base);
    expect(fixture.nativeElement.querySelector('[data-classification]')).toBeNull();
  });

  it('applies published category and tag choices individually within the editor limit', async () => {
    const component = await setup({ ...base, status: 'Published' });
    const service = TestBed.inject(ArticleService);
    service.suggestClassification = vi.fn(() => of({
      category: 'Sports', tags: ['CAMPUS', 'CHED', 'Commission on Higher Education', 'Football', 'Teams'],
    }));
    const buttons = () => Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('[data-classification] button'));
    const click = (label: string) => {
      buttons().find(button => button.textContent.trim() === label)!.click();
      fixture.detectChanges();
    };
    fixture.detectChanges();
    click('Suggest category and tags');
    expect(service.suggestClassification).toHaveBeenCalledExactlyOnceWith(base.id);
    expect(component.form.controls.category.value).toBe('News');
    expect(component.form.controls.tags.value).toEqual(['campus']);
    expect(buttons().map(button => button.textContent.trim())).toEqual([
      'Suggest category and tags', 'Use Sports', '+ CHED', '+ Football', '+ Teams', 'Dismiss',
    ]);
    click('+ Football');
    click('Use Sports');
    click('+ CHED');
    click('+ Teams');
    expect(component.form.controls.category.value).toBe('Sports');
    expect(component.form.controls.tags.value).toEqual(['campus', 'Football', 'CHED']);
    expect(update).not.toHaveBeenCalled();
  });

  it('previews editorial options and applies them without saving or regenerating the URL', async () => {
    const component = await setup({ ...base, status: 'Published' });
    const service = TestBed.inject(ArticleService);
    service.suggestEditorial = vi.fn(() => of({ suggestions: ['Campus news'] }));
    component.onSlugInput();
    fixture.detectChanges();
    const click = (label: string) => {
      const buttons = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('app-editorial-suggestions button'));
      buttons.find(button => button.textContent.trim() === label)!.click();
      fixture.detectChanges();
    };
    click('Suggest headlines');
    expect(component.form.controls.title.value).toBe(base.title);
    click('Use headline');
    expect(component.form.controls.title.value).toBe('Campus news');
    expect(component.form.controls.slug.value).toBe(base.slug);
    click('Suggest SEO description');
    expect(component.form.controls.seoDescription.value).toBe('');
    click('Use description');
    expect(component.form.controls.seoDescription.value).toBe('Campus news');
    expect(update).not.toHaveBeenCalled();
  });

  it('reviews only the selected published range and leaves rich text intact', async () => {
    const component = await setup({ ...base, status: 'Published' });
    const service = TestBed.inject(ArticleService);
    service.getEditorialSource = vi.fn(() => of({ text: 'Campus news today', sourceHash: 'hash' }));
    service.suggestEditorial = vi.fn(() => of({ suggestions: ['News today'] }));
    component.form.controls.content.setValue('<p>Unsaved text</p>');
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('app-editorial-suggestions[kind="grammar"]');
    panel.querySelector('button').click();
    fixture.detectChanges();
    panel.querySelector('textarea').setSelectionRange(7, 17);
    panel.querySelector('button').click();
    fixture.detectChanges();
    expect(service.suggestEditorial).toHaveBeenCalledExactlyOnceWith(base.id,
      { kind: 'grammar', start: 7, end: 17, sourceHash: 'hash' });
    expect(panel.textContent).toContain('News today');
    expect(component.form.controls.content.value).toBe('<p>Unsaved text</p>');
    expect(update).not.toHaveBeenCalled();
  });

  it('only suggests from the stored published article and applies the result without saving', async () => {
    const component = await setup({ ...base, status: 'Published' });
    component.form.controls.content.setValue('Unsaved body');
    component.suggestExcerpt();
    expect(suggestExcerpt).toHaveBeenCalledExactlyOnceWith(base.id);
    expect(component.form.controls.excerpt.value).toBe(base.excerpt);
    expect(component.excerptSuggestion()).toBe('Suggested summary.');
    component.applyExcerptSuggestion();
    expect(component.form.controls.excerpt.value).toBe('Suggested summary.');
    expect(component.form.controls.excerpt.dirty).toBe(true);
    expect(component.excerptSuggestion()).toBe('');
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects suggestions for a stored draft even if the form status is changed', async () => {
    const component = await setup(base);
    component.form.controls.status.setValue('Published');
    component.suggestExcerpt();
    expect(suggestExcerpt).not.toHaveBeenCalled();
  });

  it('adds an external name with commas using Enter and saves it separately from staff IDs', async () => {
    const component = await setup();
    const input = type(' Campus News Agency, Inc. ');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(component.selectedCredits().photoby).toEqual([{ staffId: null, name: 'Campus News Agency, Inc.' }]);
    await save();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ photoByIds: [], externalPhotoCredits: ['Campus News Agency, Inc.'] }));
  });

  it('supports mixed staff and external chips and removes only the chosen external name', async () => {
    const component = await setup();
    component.onCreditFocus('photoby'); component.selectCredit(photographer);
    type('Outside Person'); component.addExternalPhotoCredit();
    type('Other Organization'); component.addExternalPhotoCredit();
    component.removeCredit('photoby', null, 'Outside Person');
    expect(component.selectedCredits().photoby.map(c => c.name)).toEqual(['Staff Photographer', 'Other Organization']);
    type('other organization'); component.addExternalPhotoCredit();
    expect(component.selectedCredits().photoby.length).toBe(2);
    await save();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ photoByIds: [photographer.staffId], externalPhotoCredits: ['Other Organization'] }));
  });

  it('hydrates external and historical staff credits during editing and explicitly saves removals', async () => {
    const revision = 'a'.repeat(64);
    const component = await setup({ ...base, revision, photoby: 'Former Photographer, Agency, Inc.', credits: [...base.credits!,
      { staffId: 'former-id', creditedName: 'Former Photographer', creditType: 'photo' },
      { staffId: null, creditedName: 'Agency, Inc.', creditType: 'photo' }] });
    expect(component.selectedCredits().photoby.map(c => c.name)).toEqual(['Former Photographer', 'Agency, Inc.']);
    component.removeCredit('photoby', null, 'Agency, Inc.');
    await save();
    expect(update).toHaveBeenCalledWith(base.id, expect.objectContaining({ photoByIds: ['former-id'], externalPhotoCredits: [] }), revision);
  });

  it('retains a legacy text credit as one whole name', async () => {
    const legacy = 'Archive, Community Organization';
    const component = await setup({ ...base, photoby: legacy });
    expect(component.selectedCredits().photoby).toEqual([{ staffId: null, name: legacy }]);
    await save();
    expect(update).toHaveBeenCalledWith(base.id, expect.objectContaining({ externalPhotoCredits: [legacy] }), undefined);
  });

  it('restores structured draft credits without splitting comma-containing names or losing staff links', async () => {
    localStorage.setItem('create-article-draft', JSON.stringify({ ...base, photoby: 'Staff Photographer, Agency, Inc.',
      selectedCredits: { author: [{ staffId: writer.staffId, name: writer.name }],
        photoby: [{ staffId: photographer.staffId, name: photographer.name }, { staffId: null, name: 'Agency, Inc.' }],
        graphicby: [], illusrationby: [] } }));
    const component = await setup();
    expect(component.selectedCredits().photoby).toEqual([{ staffId: photographer.staffId, name: photographer.name }, { staffId: null, name: 'Agency, Inc.' }]);
    await save();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ photoByIds: [photographer.staffId], externalPhotoCredits: ['Agency, Inc.'] }));
  });

  it('keeps explicitly removed draft credits empty and preserves legacy drafts without structured credits', async () => {
    localStorage.setItem('create-article-draft', JSON.stringify({ ...base, photoby: 'Stale Agency',
      selectedCredits: { photoby: [] } }));
    const component = await setup();
    expect(component.selectedCredits().photoby).toEqual([]);
    expect(component.form.controls.photoby.value).toBe('');
  });

  it('restores a legacy draft photo string without splitting organization commas', async () => {
    localStorage.setItem('create-article-draft', JSON.stringify({ ...base, photoby: 'Archive, Inc.' }));
    const component = await setup();
    expect(component.selectedCredits().photoby).toEqual([{ staffId: null, name: 'Archive, Inc.' }]);
  });

  it('selects the highlighted staff suggestion with Enter without submitting the form', async () => {
    const component = await setup();
    const input = type('Staff Photo');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(component.selectedCredits().photoby).toEqual([{ staffId: photographer.staffId, name: photographer.name }]);
    expect(create).not.toHaveBeenCalled();
  });

  it('renders HTML-looking names as text and enforces the combined length limit', async () => {
    const component = await setup();
    const name = '<img src=x onerror=alert(1)>';
    type(name); component.addExternalPhotoCredit(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(name);
    expect(fixture.nativeElement.querySelector('img[src="x"]')).toBeNull();
    type('x'.repeat(2000)); component.addExternalPhotoCredit();
    expect(component.photoCreditError()).toBeTruthy();
    expect(component.selectedCredits().photoby.length).toBe(1);
  });

  it('uses headline and lead text for relevance and waits for the editor to select tags', async () => {
    const headlineTopic = 'Student Council Elections';
    const leadTopic = 'Voter Registration';
    const bodyTopic = 'Campus Parking';
    const component = await setup({
      ...base,
      title: headlineTopic,
      content: `<p>The story covers ${leadTopic}.</p><p>${bodyTopic} was discussed previously.</p>`,
      tags: [],
    }, [bodyTopic, headlineTopic, leadTopic]);

    expect(component.suggestedTags()[0]).toBe(headlineTopic);
    expect(component.suggestedTags()).toContain(leadTopic);
    expect(component.form.controls.tags.value).toEqual([]);
    component.addTag(headlineTopic);
    expect(component.form.controls.tags.value).toEqual([headlineTopic]);
    expect(component.suggestedTags()).not.toContain(headlineTopic);
  });

  it('suggests an existing acronym when the headline spells out its organization', async () => {
    const fullName = 'Commission on Higher Education';
    const component = await setup({ ...base, title: fullName, tags: [] }, ['CHED']);
    expect(component.suggestedTags()[0]).toBe('CHED');
    expect(component.suggestedTags()).not.toContain(fullName);
    component.addTag('CHED');
    component.addTag(fullName);
    expect(component.form.controls.tags.value).toEqual(['CHED']);
  });

  it('lets an editor replace the final tag and requires a tag at submit', async () => {
    const component = await setup();
    await prepareSave(['campus']);
    component.removeTag('campus');
    expect(component.form.controls.tags.value).toEqual([]);
    component.submit();
    fixture.detectChanges();
    expect(component.showConfirmModal()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Choose at least one tag.');
    expect(create).not.toHaveBeenCalled();

    component.addTag('Campus, Elections');
    component.addTag('---');
    expect(component.form.controls.tags.value).toEqual([]);

    component.addTag('  Voter   Registration  ');
    component.addTag('voter registration');
    expect(component.form.controls.tags.value).toEqual(['Voter Registration']);
    component.submit();
    expect(component.showConfirmModal()).toBe(true);
    component.onConfirmSave();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ tags: ['Voter Registration'] }));
  });

  it('prefers a published tag when searching and uses Enter to select it without submitting', async () => {
    const component = await setup(undefined, ['Campus Journalism', 'Campus Sports']);
    const input = fixture.nativeElement.querySelector('#article-tag-input') as HTMLInputElement;
    input.focus();
    input.value = '  campus   jour ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(component.form.controls.tags.value).toEqual(['Campus Journalism']);
    expect(component.showConfirmModal()).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('preserves older articles with more than three tags and prevents adding another tag', async () => {
    const tags = ['Campus', 'Education', 'Student Council', 'Elections'];
    const component = await setup({ ...base, tags });
    await prepareSave(tags);
    component.addTag('New topic');
    expect(component.form.controls.tags.value).toEqual(tags);

    component.submit();
    expect(component.showConfirmModal()).toBe(true);
    component.onConfirmSave();
    expect(update).toHaveBeenCalledWith(base.id, expect.objectContaining({ tags }), undefined);
  });
});
