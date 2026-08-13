from rest_framework import serializers
from django.contrib.auth import authenticate
from .models import CustomUser
import re


def validate_password_strength(value):
    if not re.search(r'[A-Z]', value):
        raise serializers.ValidationError('Password must contain at least one uppercase letter (A-Z).')
    if not re.search(r'[a-z]', value):
        raise serializers.ValidationError('Password must contain at least one lowercase letter (a-z).')
    if not re.search(r'[0-9]', value):
        raise serializers.ValidationError('Password must contain at least one digit (0-9).')
    if not re.search(r'[^A-Za-z0-9]', value):
        raise serializers.ValidationError('Password must contain at least one special character (e.g., !@#$%^&*).')
    return value


class RegisterSerializer(serializers.ModelSerializer):
    """Serializer for user registration."""
    password = serializers.CharField(write_only=True, min_length=8, validators=[validate_password_strength])
    profile_picture = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = CustomUser
        fields = ['email', 'password', 'first_name', 'last_name', 'role', 'profile_picture']

    def create(self, validated_data):
        # Generate a unique username from email
        email = validated_data['email']
        username = email.split('@')[0]

        # Ensure username uniqueness
        base_username = username
        counter = 1
        while CustomUser.objects.filter(username=username).exists():
            username = f'{base_username}{counter}'
            counter += 1

        user = CustomUser.objects.create_user(
            username=username,
            email=validated_data['email'],
            password=validated_data['password'],
            first_name=validated_data.get('first_name', ''),
            last_name=validated_data.get('last_name', ''),
            role=validated_data.get('role', CustomUser.Role.STUDENT),
            profile_picture=validated_data.get('profile_picture', None),
        )
        return user


class LoginSerializer(serializers.Serializer):
    """Serializer for user login."""
    email = serializers.EmailField()
    password = serializers.CharField()

    def validate(self, data):
        user = authenticate(email=data['email'], password=data['password'])
        if user is None:
            raise serializers.ValidationError('Invalid email or password.')
        if not user.is_active:
            raise serializers.ValidationError('This account has been deactivated.')
        data['user'] = user
        return data
