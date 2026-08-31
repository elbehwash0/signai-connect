from django.conf import settings as django_settings
from django.contrib.auth import get_user_model
import requests
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from django.db.models import Q
from .models import Post, PostReaction, Comment, CommentLike, Follow, Notification
from rest_framework.response import Response
from rest_framework_simplejwt.tokens import RefreshToken

from .serializers import RegisterSerializer, LoginSerializer

User = get_user_model()


def _get_profile_picture_url(user, request):
    """Return absolute URL for profile picture, or empty string."""
    if user.profile_picture and hasattr(user.profile_picture, 'url'):
        return request.build_absolute_uri(user.profile_picture.url)
    return ''


@api_view(['POST'])
@permission_classes([AllowAny])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def register_view(request):
    """
    Register a new user.
    Accepts multipart/form-data for profile picture upload.
    Returns JWT tokens and user info on success.
    """
    serializer = RegisterSerializer(data=request.data)
    if serializer.is_valid():
        user = serializer.save()
        refresh = RefreshToken.for_user(user)
        return Response({
            'id': user.id,
            'access': str(refresh.access_token),
            'refresh': str(refresh),
            'role': user.role,
            'is_admin': user.is_admin,
            'is_superuser': user.is_superuser,
            'email': user.email,
            'first_name': user.first_name,
            'last_name': user.last_name,
            'full_name': user.full_name,
            'profile_picture': _get_profile_picture_url(user, request),
        }, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([AllowAny])
def login_view(request):
    """
    Log in an existing user.
    Returns JWT tokens, user role, full_name, and profile_picture URL on success.
    """
    serializer = LoginSerializer(data=request.data)
    if serializer.is_valid():
        user = serializer.validated_data['user']
        refresh = RefreshToken.for_user(user)
        return Response({
            'id': user.id,
            'access': str(refresh.access_token),
            'refresh': str(refresh),
            'role': user.role,
            'is_admin': user.is_admin,
            'is_superuser': user.is_superuser,
            'email': user.email,
            'first_name': user.first_name,
            'last_name': user.last_name,
            'full_name': user.full_name,
            'profile_picture': _get_profile_picture_url(user, request),
        }, status=status.HTTP_200_OK)
    return Response(serializer.errors, status=status.HTTP_401_UNAUTHORIZED)


@api_view(['POST'])
@permission_classes([AllowAny])
def google_auth_view(request):
    """
    Authenticate (or register) a user via Google Sign-In.

    Expects JSON body: { "credential": "<google-id-token>" } OR { "access_token": "<google-access-token>" }

    Flow:
      1. Verify the token (using google-auth verify_oauth2_token or via GET request to Google userinfo endpoint).
      2. Extract user info (email, given_name, family_name, picture).
      3. get_or_create the user by email.
      4. Return our own JWT access/refresh tokens + user info.
    """
    credential = request.data.get('credential', '').strip()
    access_token = request.data.get('access_token', '').strip()

    if not credential and not access_token:
        return Response(
            {'error': 'No Google credential or access token provided.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    email = ''
    first_name = ''
    last_name = ''

    if access_token:
        # Fetch user info using the access token from Google's userinfo endpoint
        try:
            res = requests.get(
                'https://www.googleapis.com/oauth2/v3/userinfo',
                headers={'Authorization': f'Bearer {access_token}'},
                timeout=10
            )
            if res.status_code != 200:
                return Response(
                    {'error': f'Failed to retrieve user info from Google: {res.text}'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            id_info = res.json()
            email = id_info.get('email', '').lower()
            first_name = id_info.get('given_name', '')
            last_name = id_info.get('family_name', '')
        except Exception as exc:
            return Response(
                {'error': f'Error contacting Google userinfo: {exc}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
    else:
        client_id = django_settings.GOOGLE_CLIENT_ID
        if not client_id:
            return Response(
                {'error': 'Google OAuth is not configured on this server.'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        # Verify the ID token with Google
        try:
            id_info = google_id_token.verify_oauth2_token(
                credential,
                google_requests.Request(),
                client_id,
            )
            email = id_info.get('email', '').lower()
            first_name = id_info.get('given_name', '')
            last_name = id_info.get('family_name', '')
        except ValueError as exc:
            return Response(
                {'error': f'Invalid Google token: {exc}'},
                status=status.HTTP_401_UNAUTHORIZED,
            )

    if not email:
        return Response(
            {'error': 'Google account has no email address.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Get or create the user
    user, created = User.objects.get_or_create(
        email=email,
        defaults={
            'username': email,
            'first_name': first_name,
            'last_name': last_name,
            'role': User.Role.STUDENT,
        },
    )

    # Update name fields for existing users if they were previously empty
    if not created:
        updated = False
        if not user.first_name and first_name:
            user.first_name = first_name
            updated = True
        if not user.last_name and last_name:
            user.last_name = last_name
            updated = True
        if updated:
            user.save(update_fields=['first_name', 'last_name'])

    # Issue JWT tokens
    refresh = RefreshToken.for_user(user)
    return Response({
        'id': user.id,
        'access': str(refresh.access_token),
        'refresh': str(refresh),
        'role': user.role,
        'is_admin': user.is_admin,
        'is_superuser': user.is_superuser,
        'email': user.email,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'full_name': user.full_name,
        'profile_picture': _get_profile_picture_url(user, request),
        'created': created,   # true = new registration, false = existing login
    }, status=status.HTTP_200_OK)


def _serialize_post(post, request):
    user_reaction = None
    is_following_author = False
    if request.user.is_authenticated:
        reaction = PostReaction.objects.filter(post=post, user=request.user).first()
        if reaction:
            user_reaction = reaction.reaction_type
        if request.user != post.user:
            is_following_author = Follow.objects.filter(follower=request.user, following=post.user).exists()

    # Reaction counts
    reaction_counts = {}
    for r_choice in ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry']:
        reaction_counts[r_choice] = post.reactions.filter(reaction_type=r_choice).count()

    # Comments
    comments_list = []
    for c in post.comments.all().select_related('user'):
        has_liked_comment = False
        if request.user.is_authenticated:
            has_liked_comment = CommentLike.objects.filter(comment=c, user=request.user).exists()
        
        comments_list.append({
            'id': c.id,
            'userId': c.user.id,
            'userName': c.user.full_name,
            'userAvatar': _get_profile_picture_url(c.user, request),
            'text': c.text,
            'timestamp': c.created_at.isoformat(),
            'likes': c.likes.count(),
            'hasLiked': has_liked_comment,
        })

    return {
        'id': post.id,
        'userId': post.user.id,
        'userName': post.user.full_name,
        'userAvatar': _get_profile_picture_url(post.user, request),
        'content': post.content,
        'reactions': reaction_counts,
        'userReaction': user_reaction,
        'comments': comments_list,
        'timestamp': post.created_at.isoformat(),
        'isFollowingAuthor': is_following_author,
    }


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def posts_view(request):
    if request.method == 'GET':
        posts = Post.objects.all().select_related('user').prefetch_related('reactions', 'comments__user', 'comments__likes')
        serialized = [_serialize_post(p, request) for p in posts]
        return Response(serialized, status=status.HTTP_200_OK)

    elif request.method == 'POST':
        content = request.data.get('content', '').strip()
        if not content:
            return Response({'error': 'Content cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)
        post = Post.objects.create(user=request.user, content=content)
        return Response(_serialize_post(post, request), status=status.HTTP_201_CREATED)


@api_view(['PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def post_detail_view(request, pk):
    try:
        post = Post.objects.get(pk=pk)
    except Post.DoesNotExist:
        return Response({'error': 'Post not found.'}, status=status.HTTP_404_NOT_FOUND)

    if post.user != request.user:
        if request.method == 'PUT' or not request.user.is_admin:
            return Response({'error': 'You do not have permission to modify this post.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'PUT':
        content = request.data.get('content', '').strip()
        if not content:
            return Response({'error': 'Content cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)
        post.content = content
        post.save()
        return Response(_serialize_post(post, request), status=status.HTTP_200_OK)

    elif request.method == 'DELETE':
        post.delete()
        return Response({'status': 'deleted'}, status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def react_post_view(request, pk):
    try:
        post = Post.objects.get(pk=pk)
    except Post.DoesNotExist:
        return Response({'error': 'Post not found.'}, status=status.HTTP_404_NOT_FOUND)

    reaction_type = request.data.get('reaction_type') # e.g. 'like', 'love', or null
    
    if not reaction_type:
        # Remove reaction if exists
        PostReaction.objects.filter(post=post, user=request.user).delete()
    else:
        valid_reactions = ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry']
        if reaction_type not in valid_reactions:
            return Response({'error': 'Invalid reaction type.'}, status=status.HTTP_400_BAD_REQUEST)
        
        reaction, created = PostReaction.objects.get_or_create(
            post=post, user=request.user,
            defaults={'reaction_type': reaction_type}
        )
        if not created:
            reaction.reaction_type = reaction_type
            reaction.save()

        # Create notification for the post owner if it's not the user reacting to their own post
        if post.user != request.user:
            # Check if notification already exists to avoid duplicates
            Notification.objects.get_or_create(
                recipient=post.user,
                sender=request.user,
                notification_type='like',
                post=post,
                defaults={'text': f"{request.user.full_name} reacted {reaction_type} to your post."}
            )

    return Response(_serialize_post(post, request), status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def add_comment_view(request, pk):
    try:
        post = Post.objects.get(pk=pk)
    except Post.DoesNotExist:
        return Response({'error': 'Post not found.'}, status=status.HTTP_404_NOT_FOUND)

    text = request.data.get('text', '').strip()
    if not text:
        return Response({'error': 'Comment text cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)

    comment = Comment.objects.create(post=post, user=request.user, text=text)

    # Create notification for post owner
    if post.user != request.user:
        Notification.objects.create(
            recipient=post.user,
            sender=request.user,
            notification_type='comment',
            post=post,
            text=f"{request.user.full_name} commented on your post: \"{text[:30]}...\""
        )

    return Response(_serialize_post(post, request), status=status.HTTP_201_CREATED)


@api_view(['PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def comment_detail_view(request, pk):
    try:
        comment = Comment.objects.get(pk=pk)
    except Comment.DoesNotExist:
        return Response({'error': 'Comment not found.'}, status=status.HTTP_404_NOT_FOUND)

    if comment.user != request.user:
        return Response({'error': 'You do not have permission to modify this comment.'}, status=status.HTTP_403_FORBIDDEN)

    post = comment.post

    if request.method == 'PUT':
        text = request.data.get('text', '').strip()
        if not text:
            return Response({'error': 'Comment text cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)
        comment.text = text
        comment.save()
        return Response(_serialize_post(post, request), status=status.HTTP_200_OK)

    elif request.method == 'DELETE':
        comment.delete()
        return Response(_serialize_post(post, request), status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def like_comment_view(request, pk):
    try:
        comment = Comment.objects.get(pk=pk)
    except Comment.DoesNotExist:
        return Response({'error': 'Comment not found.'}, status=status.HTTP_404_NOT_FOUND)

    like_qs = CommentLike.objects.filter(comment=comment, user=request.user)
    if like_qs.exists():
        like_qs.delete()
    else:
        CommentLike.objects.create(comment=comment, user=request.user)

        # Notify comment owner
        if comment.user != request.user:
            Notification.objects.get_or_create(
                recipient=comment.user,
                sender=request.user,
                notification_type='like',
                post=comment.post,
                defaults={'text': f"{request.user.full_name} liked your comment."}
            )

    return Response(_serialize_post(comment.post, request), status=status.HTTP_200_OK)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def search_users_view(request):
    query = request.query_params.get('search', '').strip()
    if not query:
        users = User.objects.exclude(id=request.user.id)[:10]
    else:
        users = User.objects.filter(
            Q(first_name__icontains=query) |
            Q(last_name__icontains=query) |
            Q(email__icontains=query)
        ).exclude(id=request.user.id)

    results = []
    for u in users:
        results.append({
            'id': u.id,
            'userName': u.full_name,
            'userAvatar': _get_profile_picture_url(u, request),
            'email': u.email,
        })
    return Response(results, status=status.HTTP_200_OK)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def user_profile_view(request, pk):
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)

    is_following = Follow.objects.filter(follower=request.user, following=user).exists()
    followers_count = user.followers.count()
    following_count = user.following.count()
    posts_count = user.posts.count()

    user_posts = Post.objects.filter(user=user).select_related('user').prefetch_related('reactions', 'comments__user', 'comments__likes')
    serialized_posts = [_serialize_post(p, request) for p in user_posts]

    profile_data = {
        'id': user.id,
        'userName': user.full_name,
        'firstName': user.first_name,
        'lastName': user.last_name,
        'userAvatar': _get_profile_picture_url(user, request),
        'email': user.email,
        'role': user.role,
        'isSuperUser': user.is_superuser,
        'followersCount': followers_count,
        'followingCount': following_count,
        'postsCount': posts_count,
        'isFollowing': is_following,
        'posts': serialized_posts,
    }
    return Response(profile_data, status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def follow_user_view(request, pk):
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)

    if user == request.user:
        return Response({'error': 'You cannot follow yourself.'}, status=status.HTTP_400_BAD_REQUEST)

    follow_qs = Follow.objects.filter(follower=request.user, following=user)
    if follow_qs.exists():
        follow_qs.delete()
        is_following = False
    else:
        Follow.objects.create(follower=request.user, following=user)
        is_following = True

        # Create follow notification
        Notification.objects.get_or_create(
            recipient=user,
            sender=request.user,
            notification_type='follow',
            defaults={'text': f"{request.user.full_name} started following you."}
        )

    return Response({
        'isFollowing': is_following,
        'followersCount': user.followers.count(),
    }, status=status.HTTP_200_OK)


@api_view(['PUT'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def update_profile_view(request):
    user = request.user
    first_name = request.data.get('first_name', '').strip()
    last_name = request.data.get('last_name', '').strip()
    
    if first_name:
        user.first_name = first_name
    if last_name:
        user.last_name = last_name

    # Replacing a photo must delete the one it replaces. Django's storage renames
    # on collision rather than overwriting, so without this every save left
    # another user_<id>_avatar_<random>.png behind — one account here had
    # accumulated fourteen.
    old_picture = user.profile_picture.name if user.profile_picture else ''

    profile_picture = request.FILES.get('profile_picture')
    if profile_picture:
        user.profile_picture = profile_picture
    else:
        # A data: URL from the profile page's file reader. There used to be an
        # `http`-prefixed branch here that did `requests.get(pic_url)` — a
        # server-side request to any address a client names, which on a hosted
        # box reaches the metadata endpoint and anything else on the private
        # network. Nothing sent an http URL on purpose: it fired because the
        # profile form posted the existing photo's own absolute media URL back
        # on every save, so the server re-downloaded its own file under a new
        # name. Both halves are gone.
        pic_url = request.data.get('profile_picture')
        if isinstance(pic_url, str) and pic_url.startswith('data:image'):
            import base64
            from django.core.files.base import ContentFile
            try:
                header, imgstr = pic_url.split(';base64,')
                ext = header.split('/')[-1]
                data = ContentFile(base64.b64decode(imgstr), name=f"user_{user.id}_avatar.{ext}")
                user.profile_picture.save(data.name, data, save=False)
            except Exception:
                pass

    user.save()

    if old_picture and user.profile_picture.name != old_picture:
        try:
            user.profile_picture.storage.delete(old_picture)
        except Exception:
            # An orphaned file is not worth failing the rename over.
            pass

    return Response({
        'id': user.id,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'full_name': user.full_name,
        'profile_picture': _get_profile_picture_url(user, request),
        'role': user.role,
        'is_superuser': user.is_superuser,
    }, status=status.HTTP_200_OK)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def notifications_view(request):
    notifications = Notification.objects.filter(recipient=request.user).select_related('sender', 'post')
    serialized = []
    for n in notifications:
        serialized.append({
            'id': n.id,
            'type': n.notification_type,
            'text': n.text,
            'isRead': n.is_read,
            'timestamp': n.created_at.isoformat(),
            'postId': n.post.id if n.post else None,
            'senderName': n.sender.full_name if n.sender else 'System',
            'senderAvatar': _get_profile_picture_url(n.sender, request) if n.sender else '',
        })
    return Response(serialized, status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def mark_notifications_read_view(request):
    Notification.objects.filter(recipient=request.user, is_read=False).update(is_read=True)
    return Response({'status': 'marked read'}, status=status.HTTP_200_OK)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def admin_stats_view(request):
    if not request.user.is_admin:
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
    
    total_users = User.objects.count()
    active_users = User.objects.filter(is_active=True).count()
    student_users = User.objects.filter(role=User.Role.STUDENT).count()
    teacher_users = User.objects.filter(role=User.Role.TEACHER).count()
    admin_users = User.objects.filter(role=User.Role.ADMIN).count()
    total_posts = Post.objects.count()
    total_signs = 9  # Static count of dictionary entries
    
    return Response({
        'total_users': total_users,
        'active_users': active_users,
        'student_users': student_users,
        'teacher_users': teacher_users,
        'admin_users': admin_users,
        'total_posts': total_posts,
        'total_signs': total_signs,
    }, status=status.HTTP_200_OK)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def admin_users_view(request):
    if not request.user.is_admin:
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
    
    users = User.objects.all().order_by('-date_joined')
    results = []
    for u in users:
        results.append({
            'id': u.id,
            'first_name': u.first_name,
            'last_name': u.last_name,
            'email': u.email,
            'role': u.role,
            'is_active': u.is_active,
            'is_superuser': u.is_superuser,
            'date_joined': u.date_joined.strftime('%Y-%m-%d') if u.date_joined else '',
            'profile_picture': _get_profile_picture_url(u, request),
        })
    return Response(results, status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def admin_create_user_view(request):
    if not request.user.is_admin:
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
    
    first_name = request.data.get('first_name', '').strip()
    last_name = request.data.get('last_name', '').strip()
    email = request.data.get('email', '').strip().lower()
    password = request.data.get('password', '')
    role = request.data.get('role', 'STUDENT')
    make_superuser = request.data.get('is_superuser', False)
    
    if not email or not password or not first_name or not last_name:
        return Response({'error': 'All fields are required.'}, status=status.HTTP_400_BAD_REQUEST)
        
    if User.objects.filter(email=email).exists():
        return Response({'error': 'A user with this email already exists.'}, status=status.HTTP_400_BAD_REQUEST)
        
    # Check permissions: only superusers can create superusers
    if make_superuser and not request.user.is_superuser:
        return Response({'error': 'Only Super Admins can create Super Admins.'}, status=status.HTTP_403_FORBIDDEN)
        
    # Generate unique username
    username = email.split('@')[0]
    base_username = username
    counter = 1
    while User.objects.filter(username=username).exists():
        username = f'{base_username}{counter}'
        counter += 1
        
    try:
        user = User.objects.create_user(
            username=username,
            email=email,
            password=password,
            first_name=first_name,
            last_name=last_name,
            role=role
        )
        if make_superuser:
            user.is_superuser = True
            user.is_staff = True
            user.save()
        return Response({
            'id': user.id,
            'email': user.email,
            'first_name': user.first_name,
            'last_name': user.last_name,
            'role': user.role,
            'is_superuser': user.is_superuser,
            'is_active': user.is_active,
        }, status=status.HTTP_201_CREATED)
    except Exception as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def admin_toggle_active_view(request, pk):
    if not request.user.is_admin:
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)
        
    if user == request.user:
        return Response({'error': 'You cannot deactivate your own account.'}, status=status.HTTP_400_BAD_REQUEST)
        
    user.is_active = not user.is_active
    user.save()
    return Response({'is_active': user.is_active}, status=status.HTTP_200_OK)


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def admin_delete_user_view(request, pk):
    if not request.user.is_admin:
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)
        
    if user == request.user:
        return Response({'error': 'You cannot delete your own account.'}, status=status.HTTP_400_BAD_REQUEST)
        
    # Check hierarchy: regular admin cannot delete superuser or other admins
    if not request.user.is_superuser and (user.is_superuser or user.role == User.Role.ADMIN):
        return Response({'error': 'Regular admins cannot delete other admins or super admins.'}, status=status.HTTP_403_FORBIDDEN)
        
    user.delete()
    return Response({'status': 'deleted'}, status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def admin_change_role_view(request, pk):
    # Only superusers (Super Admin) can change roles/permissions
    if not request.user.is_superuser:
        return Response({'error': 'Only Super Admins can change user roles.'}, status=status.HTTP_403_FORBIDDEN)
        
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)
        
    if user == request.user:
        return Response({'error': 'You cannot change your own role.'}, status=status.HTTP_400_BAD_REQUEST)
        
    new_role = request.data.get('role') # 'STUDENT', 'ADMIN', or 'SUPER_ADMIN'
    
    if new_role == 'SUPER_ADMIN':
        user.is_superuser = True
        user.is_staff = True
        user.role = User.Role.ADMIN
    elif new_role == 'ADMIN':
        user.is_superuser = False
        user.is_staff = True
        user.role = User.Role.ADMIN
    elif new_role == 'STUDENT': # regular User
        user.is_superuser = False
        user.is_staff = False
        user.role = User.Role.STUDENT
    else:
        return Response({'error': 'Invalid role choice.'}, status=status.HTTP_400_BAD_REQUEST)
        
    user.save()
    return Response({
        'id': user.id,
        'role': user.role,
        'is_superuser': user.is_superuser
    }, status=status.HTTP_200_OK)

