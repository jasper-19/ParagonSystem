import { PageLoaderComponent } from '../../shared/components/page-loader/page-loader';
import {
  Component,
  OnInit,
  computed,
  inject,
  signal,
  DestroyRef,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';

import { EditorialBoardService } from '../../core/services/editorial-board.service';
import { SocketService } from '../../core/services/socket.service';

@Component({
  selector: 'app-editorial-board',
  standalone: true,
  imports: [CommonModule, PageLoaderComponent],
  templateUrl: './editorial-board.html',
  styleUrl: './editorial-board.scss',
})
export class EditorialBoard implements OnInit {
  private readonly editorialBoardService =
    inject(EditorialBoardService);

  private readonly destroyRef = inject(DestroyRef);

  private readonly socketService =
    inject(SocketService);

  private readonly boardSignal = toSignal(
    this.editorialBoardService.board$,
    {
      initialValue:
        this.editorialBoardService.getCurrentBoard(),
    }
  );

  readonly academicYear = computed(
    () => this.boardSignal().academicYear
  );

  readonly sections = computed(
    () => this.boardSignal().sections
  );

  readonly adviser = computed(
    () => this.boardSignal().adviser
  );

  readonly coAdviser = computed(
    () => this.boardSignal().coAdviser
  );

  readonly loading = signal(true);
  readonly loadError = signal(false);
  private readonly failedImages = signal(new Set<string>());
  private boardRequest?: Subscription;

  readonly totalMembers = computed(() =>
    this.sections().reduce(
      (total, section) => total + section.members.length,
      0
    )
  );

  readonly hasBoard = computed(() =>
    this.sections().length > 0 ||
    this.adviser().name.trim().length > 0 ||
    this.coAdviser().name.trim().length > 0
  );

  private readonly handleEditorialBoardUpdated = (): void => {
    console.log('📡 Refreshing public editorial board');

    this.loadActiveBoard(false);
  };

  ngOnInit(): void {
    // Initial page load
    this.loadActiveBoard(true);

    // Subsequent realtime refreshes
    const stopUpdates = this.socketService.onEditorialBoardUpdated(this.handleEditorialBoardUpdated);
    const stopConnect = this.socketService.on<void>('connect', this.handleEditorialBoardUpdated);
    this.destroyRef.onDestroy(() => {
      stopUpdates();
      stopConnect();
    });
  }

  private loadActiveBoard(showPageLoader: boolean): void {
    this.loadError.set(false);
    const showLoader = showPageLoader || this.loading();
    this.boardRequest?.unsubscribe();

    if (showLoader) {
      this.loading.set(true);
    }

    this.boardRequest = this.editorialBoardService
      .loadActiveBoard()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          if (showLoader) {
            this.loading.set(false);
          }
        })
      )
      .subscribe({
        error: (err: unknown) => {
          if (showLoader || !this.hasBoard()) {
            this.loadError.set(true);
          }

          console.error(
            'Failed to load the public editorial board',
            err
          );
        },
      });
  }

  retry(): void {
    this.loadActiveBoard(true);
  }

  imageAvailable(image?: string): boolean {
    return !!image && !this.failedImages().has(image);
  }

  onImageError(image?: string): void {
    if (image) this.failedImages.update(images => new Set(images).add(image));
  }

  yearLabel(yearLevel: string): string {
    return yearLevel.replace(/_/g, ' ');
  }

  sectionId(title: string, index: number): string {
    const slug = title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    return `board-section-${slug || index + 1}`;
  }
}
